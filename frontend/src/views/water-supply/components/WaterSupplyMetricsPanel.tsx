import { Alert, Group, Loader, SegmentedControl, Stack, Text } from '@mantine/core';
import { IconAlertTriangle, IconChartLine, IconDatabaseOff, IconTable } from '@tabler/icons-react';
import type { ReactNode } from 'react';

import { resolveWindow, useSourceSelection } from '../hooks/useSourceSelection';
import { useWaterSupplyMetrics } from '../hooks/useWaterSupplyMetrics';
import { useWaterSupplyStore, type MetricsViewMode } from '../store';
import { FEW_WATER_YEARS, METRICS, type MetricKey } from '../utils/metrics';
import { compareWindows, windowLabel } from '../utils/volumes';
import { SourceChips } from './SourceChips';
import { WaterSupplyMetricsChart, type MetricsChartSeries } from './WaterSupplyMetricsChart';
import { WaterSupplyMetricsTable } from './WaterSupplyMetricsTable';

import styles from './WaterSupplyMetricsPanel.module.css';

const viewOption = (value: MetricsViewMode, icon: ReactNode, label: string) => ({
  value,
  label: (
    <Group gap={6} wrap="nowrap">
      {icon}
      <span>{label}</span>
    </Group>
  ),
});

const VIEW_OPTIONS = [
  viewOption('chart', <IconChartLine size={14} />, 'Chart'),
  viewOption('table', <IconTable size={14} />, 'Table'),
];

const METRIC_OPTIONS = METRICS.map(({ key, label }) => ({ value: key, label }));

const PanelMessage = ({ title, children }: { title: string; children: ReactNode }) => (
  <Stack h="100%" align="center" justify="center" gap="xs">
    <IconDatabaseOff size={32} stroke={1.5} color="var(--mantine-color-dimmed)" />
    <Text fw={600} c="dimmed">
      {title}
    </Text>
    <Text size="sm" c="dimmed" ta="center">
      {children}
    </Text>
  </Stack>
);

type WaterSupplyMetricsPanelProps = {
  /** The site's `locations` ID. */
  locationId: string;
  /** Forecast location IDs crosswalked to the site; they decide its sources. */
  sourceIds: string[];
};

/**
 * How well a site's median forecasts of one window have scored, by issue
 * month, for each selected source: one metric at a time, as a chart or table.
 * Shares its sources and window with the forecasts panel.
 */
export const WaterSupplyMetricsPanel = ({
  locationId,
  sourceIds,
}: WaterSupplyMetricsPanelProps) => {
  const { sources, selectedSources, setSourceKeys, requestedWindow, setWindow } =
    useSourceSelection(sourceIds);
  // Kept in the store, so the metric and view survive selecting another location.
  const metricKey = useWaterSupplyStore((state) => state.metricKey);
  const viewMode = useWaterSupplyStore((state) => state.metricsViewMode);
  const setMetricKey = useWaterSupplyStore((state) => state.setMetricKey);
  const setViewMode = useWaterSupplyStore((state) => state.setMetricsViewMode);
  const metric = METRICS.find(({ key }) => key === metricKey) ?? METRICS[0];

  const { bySource, isLoading, error } = useWaterSupplyMetrics(locationId);
  const selectedMetrics = bySource.filter(({ source }) => selectedSources.includes(source));

  // Every window any selected source has metrics for; keep the chosen one where it exists.
  const windowKeys = [
    ...new Set(selectedMetrics.flatMap(({ windows }) => [...windows.keys()])),
  ].sort(compareWindows);
  const windowKey = resolveWindow(requestedWindow, windowKeys);

  const series: MetricsChartSeries[] = selectedMetrics.flatMap(({ source, windows }) => {
    const byIssueMonth = windowKey ? windows.get(windowKey) : undefined;
    return byIssueMonth ? [{ source, byIssueMonth }] : [];
  });
  const maxCount = Math.max(
    0,
    ...series.flatMap(({ byIssueMonth }) => [...byIssueMonth.values()].map(({ count }) => count))
  );

  let body: ReactNode;
  if (sources.length === 0) {
    body = (
      <PanelMessage title="No Forecast Sources">
        No water supply forecast sources are crosswalked to this site.
      </PanelMessage>
    );
  } else if (error) {
    body = (
      <Alert color="red" title="Couldn't load metrics" icon={<IconAlertTriangle size={18} />}>
        {error.message}
      </Alert>
    );
  } else if (isLoading) {
    body = (
      <Stack h="100%" align="center" justify="center" gap="xs">
        <Loader />
        <Text size="sm" c="dimmed">
          Loading metrics...
        </Text>
      </Stack>
    );
  } else if (series.length === 0) {
    body = (
      <PanelMessage title="No Metrics">
        No forecast metrics for the selected sources yet. Metrics need at least one complete water
        year of forecasts and observations.
      </PanelMessage>
    );
  } else {
    body = (
      <>
        <div className={styles.content}>
          {viewMode === 'chart' ? (
            <WaterSupplyMetricsChart series={series} metric={metric} />
          ) : (
            <WaterSupplyMetricsTable series={series} metric={metric} />
          )}
        </div>
        <Text size="xs" c="dimmed" className={styles.caption}>
          Each month&apos;s first median forecast (the 1st, or the next issued that week), scored
          over every complete water year (up to {maxCount} here).{' '}
          {viewMode === 'chart'
            ? `Hollow markers pool fewer than ${FEW_WATER_YEARS} water years.`
            : `Small numbers are water years pooled; shaded cells have fewer than ${FEW_WATER_YEARS}.`}
          {viewMode === 'chart' &&
            metric.floor !== undefined &&
            ` ${metric.label} below ${metric.floor} is drawn at ${metric.floor} (▼).`}
          {metric.key === 'rmse' && viewMode === 'table' && ' RMSE in KAF.'}
        </Text>
      </>
    );
  }

  return (
    <div className={styles.panel}>
      <Group gap="xs" wrap="wrap" className={styles.toolbar}>
        {sources.length > 0 && (
          <SourceChips
            sources={sources}
            selectedSources={selectedSources}
            onChange={setSourceKeys}
          />
        )}
        {windowKeys.length > 0 && windowKey && (
          <SegmentedControl
            size="xs"
            aria-label="Forecast window"
            data={windowKeys.map((key) => ({ value: key, label: windowLabel(key) }))}
            value={windowKey}
            onChange={setWindow}
          />
        )}
        <SegmentedControl
          size="xs"
          aria-label="Metric"
          data={METRIC_OPTIONS}
          value={metricKey}
          onChange={(value) => setMetricKey(value as MetricKey)}
        />
        <SegmentedControl
          size="xs"
          aria-label="Metrics view"
          data={VIEW_OPTIONS}
          value={viewMode}
          onChange={(value) => setViewMode(value as MetricsViewMode)}
          className={styles.viewToggle}
        />
      </Group>
      <div className={styles.body}>{body}</div>
    </div>
  );
};
