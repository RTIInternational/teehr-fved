import { Button, SimpleGrid, Stack, Text } from '@mantine/core';
import { DateInput } from '@mantine/dates';

import MultiSelectDropdown from '@/shared/components/MultiSelectDropdown';
import { useDatasets } from '@/shared/queries/gridded/datasets';
import type { GriddedTimeseriesFilters } from '@/shared/types/gridded/timeseries';
import { parseFullDate } from '@/shared/utils/dates';

import { DEFAULT_TIMESERIES_FILTERS, timeseriesDatasets } from '../DashboardContext';

import styles from './GriddedTimeseriesControls.module.css';

// The filters hold naive UTC datetimes; a picked range covers whole days, through
// the end of the end date.
const toDayStart = (day: string | null) => (day ? `${day}T00:00:00` : null);
const toDayEnd = (day: string | null) => (day ? `${day}T23:59:59` : null);
const toDay = (datetime: string | null) => datetime?.slice(0, 10) ?? null;

export type GriddedTimeseriesControlsProps = {
  timeseriesFilters: GriddedTimeseriesFilters;
  updateTimeseriesFilters: (patch: Partial<GriddedTimeseriesFilters>) => void;
  activeDataset: string | null;
};

const GriddedTimeseriesControls = ({
  timeseriesFilters,
  updateTimeseriesFilters,
  activeDataset,
}: GriddedTimeseriesControlsProps) => {
  const datasets = useDatasets();
  const { start_date, end_date } = timeseriesFilters;

  const rangeError =
    start_date && end_date && start_date > end_date
      ? 'End date must not be before start date.'
      : null;

  return (
    <div className={styles.controls}>
      <Stack gap="sm" className={styles.fields}>
        <MultiSelectDropdown
          label="Datasets"
          loading={datasets.isLoading}
          disabled={datasets.isLoading}
          data={datasets.data}
          value={timeseriesDatasets(timeseriesFilters, activeDataset)}
          onChange={(selected) => updateTimeseriesFilters({ datasets: selected })}
          placeholder="Select datasets..."
        />

        {/* Side by side once the sidebar is wide enough for both */}
        <SimpleGrid type="container" cols={{ base: 1, '448px': 2 }} spacing="sm">
          <DateInput
            label="Start Date (UTC)"
            valueFormat="YYYY-MM-DD"
            dateParser={parseFullDate}
            placeholder="YYYY-MM-DD"
            value={toDay(start_date)}
            onChange={(day) => updateTimeseriesFilters({ start_date: toDayStart(day) })}
            clearable
          />
          <DateInput
            label="End Date (UTC)"
            valueFormat="YYYY-MM-DD"
            dateParser={parseFullDate}
            placeholder="YYYY-MM-DD"
            value={toDay(end_date)}
            onChange={(day) => updateTimeseriesFilters({ end_date: toDayEnd(day) })}
            clearable
            error={rangeError}
          />
        </SimpleGrid>
        <Text size="xs" c="dimmed">
          Leave dates empty for up to 3 years before the map&apos;s date (max span 20 years).
        </Text>
      </Stack>

      <div className={styles.footer}>
        <Button
          fullWidth
          variant="default"
          size="sm"
          onClick={() => updateTimeseriesFilters(DEFAULT_TIMESERIES_FILTERS)}
        >
          Reset
        </Button>
      </div>
    </div>
  );
};

export default GriddedTimeseriesControls;
