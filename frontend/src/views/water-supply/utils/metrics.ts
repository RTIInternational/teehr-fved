import { WATER_SUPPLY_SOURCES, type WaterSupplySource } from '../sources';
import { normalizeMember, parseWindowVariable, toKaf, warnUnknownUnit } from './volumes';

/**
 * Water supply forecast metrics are rows of `water_supply_metrics_by_issue_month`:
 * one per site, source, window and issue month, pooling every complete water
 * year with a forecast issued in that month's first week, scoring the earliest.
 */
export const WATER_SUPPLY_METRICS_TABLE = 'water_supply_metrics_by_issue_month';

/** Values pooling fewer water years than this are marked as less reliable. */
export const FEW_WATER_YEARS = 3;

/** Issue months in water year order, October first. */
export const ISSUE_MONTHS = [10, 11, 12, 1, 2, 3, 4, 5, 6, 7, 8, 9];

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * Named for the 1st, as water supply forecasts usually are, e.g. 1 -> 'Jan 1';
 * when a source skips the 1st, the month's first forecast stands in.
 */
export const issueLabel = (month: number) => `${MONTHS[month - 1]} 1`;

export type IssueMonthMetrics = {
  issueMonth: number;
  /** Water years pooled. */
  count: number;
  /** In KAF. */
  rmse: number | null;
  /** As a fraction: 0.1 is 10% over. */
  relativeBias: number | null;
  /** Null where it can't be computed, e.g. from one water year. */
  kge: number | null;
};

export type SourceMetrics = {
  source: WaterSupplySource;
  /** By window, then issue month. */
  windows: Map<string, Map<number, IssueMonthMetrics>>;
};

export type MetricKey = 'rmse' | 'relativeBias' | 'kge';

export type MetricDefinition = {
  key: MetricKey;
  label: string;
  axisTitle: string;
  /** The score of a perfect forecast. */
  perfect: number;
  /** Values below are drawn at this floor, so one outlier can't flatten the rest. */
  floor?: number;
  format: (value: number) => string;
};

const signed = (text: string, value: number) => (value > 0 ? `+${text}` : text);

export const METRICS: MetricDefinition[] = [
  {
    key: 'rmse',
    label: 'RMSE',
    axisTitle: 'RMSE (KAF)',
    perfect: 0,
    format: (value) => value.toLocaleString(undefined, { maximumFractionDigits: 0 }),
  },
  {
    key: 'relativeBias',
    label: 'Rel. bias',
    axisTitle: 'Relative bias',
    perfect: 0,
    format: (value) => signed(`${(value * 100).toFixed(1)}%`, value),
  },
  {
    key: 'kge',
    label: 'KGE',
    axisTitle: 'KGE',
    perfect: 1,
    // Below the -0.41 of forecasting the mean, so poor skill stays visible.
    floor: -1,
    format: (value) => value.toFixed(2),
  },
];

const numberOrNull = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

const stringOrEmpty = (value: unknown) => (typeof value === 'string' ? value : '');

/**
 * Group a site's metrics rows by source, window and issue month. Rows of
 * other configurations, variables or members, or in units without a KAF
 * conversion, are skipped.
 */
export const buildSourceMetrics = (records: Record<string, unknown>[]): SourceMetrics[] => {
  const bySource = new Map<WaterSupplySource, SourceMetrics>();

  for (const record of records) {
    const source = WATER_SUPPLY_SOURCES.find(
      ({ forecastConfiguration }) => forecastConfiguration === record.secondary_configuration_name
    );
    const variable = parseWindowVariable(stringOrEmpty(record.secondary_variable_name));
    const issueMonth = numberOrNull(record.issue_month);
    if (!source || variable?.statistic !== 'sum' || issueMonth === null) continue;
    if (normalizeMember(stringOrEmpty(record.member)) !== 'p50') continue;

    const unitName = stringOrEmpty(record.unit_name);
    const rawRmse = numberOrNull(record.root_mean_square_error);
    const rmse = rawRmse === null ? null : toKaf(rawRmse, unitName);
    if (rawRmse !== null && rmse === null) {
      warnUnknownUnit(unitName);
      continue;
    }

    let sourceMetrics = bySource.get(source);
    if (!sourceMetrics) {
      sourceMetrics = { source, windows: new Map() };
      bySource.set(source, sourceMetrics);
    }
    let window = sourceMetrics.windows.get(variable.window);
    if (!window) {
      window = new Map();
      sourceMetrics.windows.set(variable.window, window);
    }
    window.set(issueMonth, {
      issueMonth,
      count: numberOrNull(record.count) ?? 0,
      rmse,
      relativeBias: numberOrNull(record.relative_bias),
      kge: numberOrNull(record.kling_gupta_efficiency),
    });
  }

  return WATER_SUPPLY_SOURCES.flatMap((source) => {
    const sourceMetrics = bySource.get(source);
    return sourceMetrics ? [sourceMetrics] : [];
  });
};
