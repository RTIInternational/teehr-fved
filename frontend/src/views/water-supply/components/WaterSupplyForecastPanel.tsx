import { Alert, Group, Loader, SegmentedControl, Select, Stack, Text } from '@mantine/core';
import { IconAlertTriangle, IconDatabaseOff } from '@tabler/icons-react';
import { useMemo, useState, type ReactNode } from 'react';

import { useWaterSupplyForecasts } from '../hooks/useWaterSupplyForecasts';
import { WATER_SUPPLY_SOURCES, getSource } from '../sources';
import { defaultWaterYear, waterYearOptions } from '../utils/volumes';
import { WaterSupplyChart } from './WaterSupplyChart';

import styles from './WaterSupplyForecastPanel.module.css';

const PanelMessage = ({
  icon,
  title,
  children,
}: {
  icon: ReactNode;
  title: string;
  children?: ReactNode;
}) => (
  <Stack h="100%" align="center" justify="center" gap="xs">
    {icon}
    <Text fw={600} c="dimmed">
      {title}
    </Text>
    {children && (
      <Text size="sm" c="dimmed" ta="center">
        {children}
      </Text>
    )}
  </Stack>
);

type WaterSupplyForecastPanelProps = {
  /** The site's `locations` ID. */
  locationId: string;
  /** Forecast location IDs crosswalked to the site; they decide its sources. */
  sourceIds: string[];
};

/** A site's volume forecasts for one source, window and water year. */
export const WaterSupplyForecastPanel = ({
  locationId,
  sourceIds,
}: WaterSupplyForecastPanelProps) => {
  const sources = WATER_SUPPLY_SOURCES.filter((source) =>
    sourceIds.some((id) => getSource(id) === source)
  );
  const [requestedSource, setSource] = useState<string | null>(null);
  const [waterYear, setWaterYear] = useState(defaultWaterYear);
  const [requestedWindow, setWindow] = useState<string | null>(null);

  const source = sources.find(({ prefix }) => prefix === requestedSource) ?? sources[0];
  const selectedSources = source ? [source] : [];
  const { bySource, firstWaterYear, isLoading, error } = useWaterSupplyForecasts(
    locationId,
    selectedSources,
    waterYear
  );
  const windows = bySource[0]?.windows ?? [];
  const waterYearData = useMemo(
    () =>
      waterYearOptions(firstWaterYear).map((year) => ({
        value: String(year),
        label: `WY ${year}`,
      })),
    [firstWaterYear]
  );
  // Windows vary by source and year; keep the chosen one where it exists.
  const forecastWindow = windows.find((entry) => entry.window === requestedWindow) ?? windows[0];

  let body: ReactNode;
  if (!source) {
    body = (
      <PanelMessage
        icon={<IconDatabaseOff size={32} stroke={1.5} color="var(--mantine-color-dimmed)" />}
        title="No Forecast Sources"
      >
        No water supply forecast sources are crosswalked to this site.
      </PanelMessage>
    );
  } else if (error) {
    body = (
      <Alert color="red" title="Couldn't load forecasts" icon={<IconAlertTriangle size={18} />}>
        {error.message}
      </Alert>
    );
  } else if (isLoading) {
    body = (
      <Stack h="100%" align="center" justify="center" gap="xs">
        <Loader />
        <Text size="sm" c="dimmed">
          Loading forecasts...
        </Text>
      </Stack>
    );
  } else if (!forecastWindow) {
    body = (
      <PanelMessage
        icon={<IconDatabaseOff size={32} stroke={1.5} color="var(--mantine-color-dimmed)" />}
        title="No Forecasts"
      >
        No {source.label} forecasts for water year {waterYear}. Try another water year.
      </PanelMessage>
    );
  } else {
    body = (
      <>
        <div className={styles.plot}>
          <WaterSupplyChart forecastWindow={forecastWindow} />
        </div>
        <Text size="xs" c="dimmed" className={styles.caption}>
          Exceedance is the chance the volume is exceeded: 10% exceedance is the wetter outcome.
        </Text>
      </>
    );
  }

  return (
    <div className={styles.panel}>
      <Group gap="xs" wrap="wrap" className={styles.toolbar}>
        {sources.length > 1 && (
          <SegmentedControl
            size="xs"
            aria-label="Forecast source"
            data={sources.map(({ prefix, label }) => ({ value: prefix, label }))}
            value={source?.prefix}
            onChange={setSource}
          />
        )}
        {windows.length > 0 && (
          <SegmentedControl
            size="xs"
            aria-label="Forecast window"
            data={windows.map((entry) => ({ value: entry.window, label: entry.label }))}
            value={forecastWindow?.window}
            onChange={setWindow}
          />
        )}
        <Select
          size="xs"
          aria-label="Water year"
          data={waterYearData}
          value={String(waterYear)}
          onChange={(value) => value && setWaterYear(Number(value))}
          allowDeselect={false}
          className={styles.waterYear}
        />
      </Group>
      <div className={styles.body}>{body}</div>
    </div>
  );
};
