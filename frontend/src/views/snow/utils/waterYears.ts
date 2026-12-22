import { getWaterYearForCalendarMonth } from '@/shared/utils/dates';

/** The water year (Oct 1 – Sep 30, named for its end) of a naive UTC time. */
export const waterYearOfTime = (time: string) =>
  getWaterYearForCalendarMonth(Number(time.slice(0, 4)), Number(time.slice(5, 7)));

/** A water year as the time series filter's start and end dates, covering whole days. */
export const waterYearDates = (year: number) => ({
  start_date: `${year - 1}-10-01T00:00:00`,
  end_date: `${year}-09-30T23:59:59`,
});

/** A water year as a plot axis range, from its first midnight to the next year's. */
export const waterYearExtent = (year: number): [string, string] => [
  `${year - 1}-10-01T00:00:00`,
  `${year}-10-01T00:00:00`,
];

/** The water year the picked dates cover exactly, else null. */
export const waterYearOfDates = (start: string | null, end: string | null) => {
  if (!start || !end) return null;
  const year = Number(end.slice(0, 4));
  const { start_date, end_date } = waterYearDates(year);
  return start === start_date && end === end_date ? year : null;
};

/** Water years from the latest back to the earliest of some times, newest first. */
export const waterYearsBetween = (earliest: string, latest: string) => {
  const first = waterYearOfTime(earliest);
  const last = waterYearOfTime(latest);
  return Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => last - i);
};
