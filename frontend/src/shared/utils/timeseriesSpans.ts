import { daysBefore, parseUtcTime } from './dates';

/** Quick time series ranges, back from an end time (e.g. the map's date). */
export const TIMESERIES_SPANS = [
  { value: '30d', label: '30 days', days: 30 },
  { value: '1y', label: '1 year', years: 1 },
  { value: '3y', label: '3 years', years: 3 },
  { value: '10y', label: '10 years', years: 10 },
] as const;

export type TimeseriesSpan = (typeof TIMESERIES_SPANS)[number]['value'];

export const DEFAULT_TIMESERIES_SPAN: TimeseriesSpan = '3y';

/** The start of a span ending at `end`; times are naive UTC (YYYY-MM-DDTHH:MM:SS). */
export const spanStart = (end: string, span: TimeseriesSpan) => {
  const definition = TIMESERIES_SPANS.find(({ value }) => value === span)!;
  if ('days' in definition) return daysBefore(end, definition.days);
  const date = new Date(parseUtcTime(end));
  date.setUTCFullYear(date.getUTCFullYear() - definition.years);
  return date.toISOString().slice(0, 19);
};
