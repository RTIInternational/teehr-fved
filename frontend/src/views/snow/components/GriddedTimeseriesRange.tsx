import { Group, SegmentedControl, Select } from '@mantine/core';
import { useQueries } from '@tanstack/react-query';
import { useMemo } from 'react';

import { timestepsQueryOptions } from '@/shared/queries/gridded/timesteps';
import type { GriddedTimeseriesFilters } from '@/shared/types/gridded/timeseries';
import { TIMESERIES_SPANS, type TimeseriesSpan } from '@/shared/utils/timeseriesSpans';

import { waterYearDates, waterYearOfDates, waterYearsBetween } from '../utils/waterYears';

import styles from './GriddedTimeseriesRange.module.css';

type GriddedTimeseriesRangeProps = {
  timeseriesFilters: GriddedTimeseriesFilters;
  updateTimeseriesFilters: (patch: Partial<GriddedTimeseriesFilters>) => void;
  /** The plotted datasets; the water years offered are those any of them has data in. */
  datasets: string[];
};

/**
 * Quick ranges for the time series: a span back from the map's date, or a whole
 * water year. Either replaces dates picked in the filters, and picked dates
 * clear both.
 */
export const GriddedTimeseriesRange = ({
  timeseriesFilters,
  updateTimeseriesFilters,
  datasets,
}: GriddedTimeseriesRangeProps) => {
  const { span, start_date, end_date } = timeseriesFilters;

  const timesteps = useQueries({ queries: datasets.map((ds) => timestepsQueryOptions(ds)) });
  const firsts = timesteps.map((q) => q.data?.[0]).filter((t) => t !== undefined);
  const lasts = timesteps.map((q) => q.data?.at(-1)).filter((t) => t !== undefined);
  const earliest = firsts.length > 0 ? firsts.reduce((a, b) => (a < b ? a : b)) : null;
  const latest = lasts.length > 0 ? lasts.reduce((a, b) => (a > b ? a : b)) : null;

  const waterYearData = useMemo(
    () =>
      earliest && latest
        ? waterYearsBetween(earliest, latest).map((year) => ({
            value: String(year),
            label: `WY ${year}`,
          }))
        : [],
    [earliest, latest]
  );
  const waterYear = waterYearOfDates(start_date, end_date);

  return (
    <Group gap="xs" wrap="wrap" className={styles.toolbar}>
      <SegmentedControl
        size="xs"
        aria-label="Time series range"
        data={TIMESERIES_SPANS.map(({ value, label }) => ({ value, label }))}
        // No segment is selected while dates or a water year are picked
        value={span ?? ''}
        onChange={(value) =>
          updateTimeseriesFilters({
            span: value as TimeseriesSpan,
            start_date: null,
            end_date: null,
          })
        }
      />
      <Select
        size="xs"
        aria-label="Water year"
        placeholder="Water year"
        data={waterYearData}
        value={waterYear === null ? null : String(waterYear)}
        onChange={(value) =>
          value && updateTimeseriesFilters({ span: null, ...waterYearDates(Number(value)) })
        }
        allowDeselect={false}
        disabled={waterYearData.length === 0}
        className={styles.waterYear}
      />
    </Group>
  );
};
