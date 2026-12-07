import type { TimeseriesSpan } from '@/shared/utils/timeseriesSpans';

/**
 * Null datasets means all of them. A span (e.g. 3 years back from the map's date)
 * and picked dates are exclusive: with a span the dates are null, and without one
 * at least one date is set.
 */
export type GriddedTimeseriesFilters = {
  datasets: string[] | null;
  span: TimeseriesSpan | null;
  start_date: string | null;
  end_date: string | null;
};
