import { Alert, Chip, Group, Loader, SegmentedControl, Select, Stack, Text } from '@mantine/core';
import { IconAlertTriangle, IconDatabaseOff } from '@tabler/icons-react';
import { useMemo, useState, type ReactNode } from 'react';

import { useWaterSupplyForecasts } from '../hooks/useWaterSupplyForecasts';
import { WATER_SUPPLY_SOURCES, getSource } from '../sources';
import { compareWindows, defaultWaterYear, waterYearOptions } from '../utils/volumes';
import { WaterSupplyChart, type ChartSeries } from './WaterSupplyChart';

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

const listLabels = (labels: string[]) =>
  labels.length <= 1
    ? (labels[0] ?? '')
    : `${labels.slice(0, -1).join(', ')} or ${labels[labels.length - 1]}`;

type WaterSupplyForecastPanelProps = {
  /** The site's `locations` ID. */
  locationId: string;
  /** Forecast location IDs crosswalked to the site; they decide its sources. */
  sourceIds: string[];
};

/**
 * A site's volume forecasts for one window and water year, from every source
 * by default. One selected source is plotted in full detail; several are
 * compared, with one source's observations.
 */
export const WaterSupplyForecastPanel = ({
  locationId,
  sourceIds,
}: WaterSupplyForecastPanelProps) => {
  const sources = WATER_SUPPLY_SOURCES.filter((source) =>
    sourceIds.some((id) => getSource(id) === source)
  );
  // Null until the user picks: every source.
  const [pickedPrefixes, setPickedPrefixes] = useState<string[] | null>(null);
  const [waterYear, setWaterYear] = useState(defaultWaterYear);
  const [requestedWindow, setWindow] = useState<string | null>(null);
  // Undefined until the user picks: the first source. Null: no band.
  const [requestedFocus, setFocus] = useState<string | null>();

  const selectedSources = sources.filter(
    ({ prefix }) => pickedPrefixes === null || pickedPrefixes.includes(prefix)
  );
  const { bySource, firstWaterYear, isLoading, error } = useWaterSupplyForecasts(
    locationId,
    selectedSources,
    waterYear
  );
  const waterYearData = useMemo(
    () =>
      waterYearOptions(firstWaterYear).map((year) => ({
        value: String(year),
        label: `WY ${year}`,
      })),
    [firstWaterYear]
  );

  // Every window any selected source has; keep the chosen one where it exists.
  const windowLabels = new Map(
    bySource.flatMap(({ windows }) => windows.map((entry) => [entry.window, entry.label] as const))
  );
  const windowKeys = [...windowLabels.keys()].sort(compareWindows);
  const windowKey =
    requestedWindow && windowLabels.has(requestedWindow) ? requestedWindow : windowKeys[0];

  const series: ChartSeries[] = bySource.flatMap(({ source, windows }) => {
    const forecastWindow = windows.find((entry) => entry.window === windowKey);
    return forecastWindow ? [{ source, forecastWindow }] : [];
  });
  const missingLabels = bySource
    .filter(({ source }) => !series.some((entry) => entry.source === source))
    .map(({ source }) => source.label);
  // Sources' observations barely differ, so plot one: the first source's that has any.
  const observed =
    series.find(
      ({ forecastWindow }) =>
        forecastWindow.observedTotal !== null || forecastWindow.observedToDate.length > 0
    ) ?? null;
  // A focused source that is no longer shown hands focus to the first one.
  const focusedPrefix =
    requestedFocus === null
      ? null
      : ((series.find(({ source }) => source.prefix === requestedFocus) ?? series[0])?.source
          .prefix ?? null);
  const handleSourceClick = (prefix: string) => setFocus(prefix === focusedPrefix ? null : prefix);

  const handleSourcesChange = (prefixes: string[]) => {
    // Keep at least one source.
    if (prefixes.length > 0) setPickedPrefixes(prefixes);
  };

  let body: ReactNode;
  if (sources.length === 0) {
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
  } else if (series.length === 0) {
    body = (
      <PanelMessage
        icon={<IconDatabaseOff size={32} stroke={1.5} color="var(--mantine-color-dimmed)" />}
        title="No Forecasts"
      >
        No {listLabels(selectedSources.map(({ label }) => label))} forecasts for water year{' '}
        {waterYear}. Try another water year.
      </PanelMessage>
    );
  } else {
    body = (
      <>
        <div className={styles.plot}>
          <WaterSupplyChart
            series={series}
            observed={observed}
            focusedPrefix={focusedPrefix}
            onSourceClick={handleSourceClick}
          />
        </div>
        <Text size="xs" c="dimmed" className={styles.caption}>
          {series.length > 1 &&
            'Lines are medians; click a source in the legend to show its 10–90% exceedance band. '}
          Exceedance is the chance the volume is exceeded: 10% exceedance is the wetter outcome.
          {missingLabels.length > 0 &&
            ` No ${windowLabels.get(windowKey)} forecast from ${listLabels(missingLabels)}.`}
        </Text>
      </>
    );
  }

  return (
    <div className={styles.panel}>
      <Group gap="xs" wrap="wrap" className={styles.toolbar}>
        {sources.length > 0 && (
          <Chip.Group
            multiple
            value={selectedSources.map(({ prefix }) => prefix)}
            onChange={handleSourcesChange}
          >
            <Group gap={4} wrap="nowrap">
              {sources.map(({ prefix, label }) => (
                <Chip key={prefix} value={prefix} size="xs">
                  {label}
                </Chip>
              ))}
            </Group>
          </Chip.Group>
        )}
        {windowKeys.length > 0 && (
          <SegmentedControl
            size="xs"
            aria-label="Forecast window"
            data={windowKeys.map((key) => ({ value: key, label: windowLabels.get(key) ?? key }))}
            value={windowKey}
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
