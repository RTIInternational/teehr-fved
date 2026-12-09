import type { Timeseries } from '@/shared/types/timeseries';
import { getWaterYearForCalendarMonth } from '@/shared/utils/dates';

/**
 * Water supply volumes are window variables named `volume_{MMNN}_{statistic}`,
 * with the window's start and end months: `volume_0407_sum` is the Apr-Jul
 * total and `volume_0407_cumsum` its running total. A window total's
 * `value_time` is the window start; a running total's is the start of the
 * month after the last month it covers.
 *
 * Times arrive as UTC timestamps of local midnight, so only their date part
 * is used here, as a `YYYY-MM-DD` string, never through `Date`.
 */

const WINDOW_VARIABLE = /^volume_(\d{2})(\d{2})_(sum|cumsum)$/;
const WATER_YEAR_WINDOW = '1009';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const CUBIC_METERS_PER_KAF = 1_233_481.84;
const KAF_PER_UNIT: Record<string, number> = {
  'm^3': 1 / CUBIC_METERS_PER_KAF,
};

/** Water year (Oct-Sep), named for the year it ends in. */
export const waterYearOf = (date: Date) =>
  getWaterYearForCalendarMonth(date.getFullYear(), date.getMonth() + 1);

/** Water year of an API timestamp, from its date part. */
export const waterYearOfTime = (time: string) =>
  getWaterYearForCalendarMonth(Number(time.slice(0, 4)), Number(time.slice(5, 7)));

/**
 * The water year to show first: the current one from January, when forecast
 * season is under way, and the one just ended before that.
 */
export const defaultWaterYear = (today = new Date()) => today.getFullYear();

/**
 * Water years to offer, newest first: the current one back to the first with
 * data, always including the default one, which is shown before the first is
 * known. Without a first year, just the current and default ones.
 */
export const waterYearOptions = (firstWaterYear: number | null, today = new Date()) => {
  const current = waterYearOf(today);
  const fallback = defaultWaterYear(today);
  const first = Math.min(firstWaterYear ?? fallback, fallback);
  const years: number[] = [];
  for (let year = current; year >= first; year -= 1) years.push(year);
  return years;
};

/** UTC bounds covering every window start in a water year. */
export const waterYearRange = (waterYear: number) => ({
  start: `${waterYear - 1}-10-01T00:00:00Z`,
  end: `${waterYear}-09-30T23:59:59Z`,
});

/**
 * Like waterYearRange, but extended a day so a seasonal window ending in
 * September keeps its last running total, which is dated October 1.
 */
export const waterYearObservationRange = (waterYear: number) => ({
  start: `${waterYear - 1}-10-01T00:00:00Z`,
  end: `${waterYear}-10-01T23:59:59Z`,
});

const dateOnly = (time: string) => time.slice(0, 10);

const monthStart = (year: number, month: number) => {
  const index = year * 12 + (month - 1);
  const normalizedYear = Math.floor(index / 12);
  const normalizedMonth = (index % 12) + 1;
  return `${normalizedYear}-${String(normalizedMonth).padStart(2, '0')}-01`;
};

type WindowVariable = { window: string; statistic: 'sum' | 'cumsum' };

/** The window and statistic of a window variable, e.g. 'volume_0407_sum'; null for others. */
export const parseWindowVariable = (variableName: string): WindowVariable | null => {
  const match = WINDOW_VARIABLE.exec(variableName);
  if (!match) return null;
  return { window: `${match[1]}${match[2]}`, statistic: match[3] as WindowVariable['statistic'] };
};

/** Display label for a window, e.g. '0407' -> 'Apr–Jul', '1009' -> 'Water year'. */
export const windowLabel = (window: string) => {
  if (window === WATER_YEAR_WINDOW) return 'Water year';
  const startMonth = Number(window.slice(0, 2));
  const endMonth = Number(window.slice(2, 4));
  return `${MONTHS[startMonth - 1]}–${MONTHS[endMonth - 1]}`;
};

/** First and last-plus-one month starts of a window in a water year. */
const windowDates = (window: string, waterYear: number) => {
  const startMonth = Number(window.slice(0, 2));
  const endMonth = Number(window.slice(2, 4));
  const startYear = startMonth >= 10 ? waterYear - 1 : waterYear;
  const monthCount = ((endMonth - startMonth + 12) % 12) + 1;
  return {
    start: monthStart(startYear, startMonth),
    endExclusive: monthStart(startYear, startMonth + monthCount),
  };
};

/** CBRFC official forecast members: reasonable max, 30%, most probable, 70%, reasonable min. */
const CBRFC_OFFICIAL_MEMBERS = new Map([
  ['crx', 'p10'],
  ['c30', 'p30'],
  ['cmp', 'p50'],
  ['c70', 'p70'],
  ['crn', 'p90'],
]);

/**
 * A member in the 'pXX' form: NRCS names exceedance members by number alone
 * ('50'), CBRFC's official forecast by its own codes ('cmp'), the other
 * sources as 'p50'. Remove once sources share a convention (teehr-fved#256).
 */
export const normalizeMember = (member: string) =>
  CBRFC_OFFICIAL_MEMBERS.get(member) ?? (/^\d+$/.test(member) ? `p${member}` : member);

/**
 * Exceedance probability of a member, for ordering: 'p10' -> 10. The minimum
 * is the least likely to be exceeded and the maximum the most likely.
 */
export const memberExceedance = (member: string) => {
  if (member === 'max') return 0;
  if (member === 'min') return 100;
  const match = /^p(\d+)$/.exec(member);
  return match ? Number(match[1]) : null;
};

/** A volume in KAF; null for units without a conversion. */
export const toKaf = (value: number, unitName: string) => {
  const factor = KAF_PER_UNIT[unitName];
  return factor === undefined ? null : value * factor;
};

export type VolumePoint = { date: string; kaf: number };

export type ForecastWindow = {
  window: string;
  label: string;
  /** Forecast volume by member, ordered by issue date. */
  members: Record<string, VolumePoint[]>;
  /** The window's observed total, once the window is complete. */
  observedTotal: number | null;
  /** Observed volume to date, at the start of each month after a completed one. */
  observedToDate: VolumePoint[];
};

/** Orders windows seasonal first (by start month), then the water year. */
export const compareWindows = (a: string, b: string) => {
  if (a === WATER_YEAR_WINDOW || b === WATER_YEAR_WINDOW) {
    return Number(a === WATER_YEAR_WINDOW) - Number(b === WATER_YEAR_WINDOW);
  }
  const order = (window: string) => (Number(window.slice(0, 2)) + 2) % 12; // Oct first
  return order(a) - order(b) || a.localeCompare(b);
};

const warnedUnits = new Set<string>();
export const warnUnknownUnit = (unitName: string) => {
  if (warnedUnits.has(unitName)) return;
  warnedUnits.add(unitName);
  console.warn(`Water supply: skipping volumes in unsupported unit '${unitName}'`);
};

/**
 * Group a water year's forecasts and observations by window, in KAF. Only
 * windows with forecasts are returned, and only `windowKeys` when given;
 * values outside the water year are dropped.
 */
export const buildForecastWindows = (
  forecasts: Timeseries[],
  observations: Timeseries[],
  waterYear: number,
  windowKeys?: readonly string[]
): ForecastWindow[] => {
  const windows = new Map<string, ForecastWindow>();
  const datesByWindow = new Map<string, ReturnType<typeof windowDates>>();
  const datesOf = (window: string) => {
    if (!datesByWindow.has(window)) datesByWindow.set(window, windowDates(window, waterYear));
    return datesByWindow.get(window)!;
  };

  for (const series of forecasts) {
    const variable = parseWindowVariable(series.variable_name);
    if (variable?.statistic !== 'sum' || !series.reference_time || !series.member) continue;
    if (windowKeys && !windowKeys.includes(variable.window)) continue;
    const { start } = datesOf(variable.window);
    const issueDate = dateOnly(series.reference_time);

    for (const point of series.timeseries) {
      if (dateOnly(point.value_time) !== start) continue;
      const kaf = toKaf(point.value, series.unit_name);
      if (kaf === null) {
        warnUnknownUnit(series.unit_name);
        continue;
      }
      let window = windows.get(variable.window);
      if (!window) {
        window = {
          window: variable.window,
          label: windowLabel(variable.window),
          members: {},
          observedTotal: null,
          observedToDate: [],
        };
        windows.set(variable.window, window);
      }
      (window.members[normalizeMember(series.member)] ??= []).push({ date: issueDate, kaf });
    }
  }

  for (const series of observations) {
    const variable = parseWindowVariable(series.variable_name);
    const window = variable && windows.get(variable.window);
    if (!window) continue;
    const { start, endExclusive } = datesOf(variable.window);

    for (const point of series.timeseries) {
      const date = dateOnly(point.value_time);
      const kaf = toKaf(point.value, series.unit_name);
      if (kaf === null) {
        warnUnknownUnit(series.unit_name);
        continue;
      }
      if (variable.statistic === 'sum' && date === start) {
        window.observedTotal = kaf;
      } else if (variable.statistic === 'cumsum' && date > start && date <= endExclusive) {
        window.observedToDate.push({ date, kaf });
      }
    }
  }

  for (const window of windows.values()) {
    Object.values(window.members).forEach((points) =>
      points.sort((a, b) => a.date.localeCompare(b.date))
    );
    window.observedToDate.sort((a, b) => a.date.localeCompare(b.date));
  }

  return [...windows.values()].sort((a, b) => compareWindows(a.window, b.window));
};
