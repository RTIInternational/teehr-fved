import { Center, Text } from '@mantine/core';
import Plotly from 'plotly.js-dist-min';
import { useEffect, useMemo, useRef } from 'react';

import { usePlotResize } from '@/shared/hooks/usePlotResize';
import { usePlotScheme } from '@/shared/hooks/usePlotScheme';
import { plotConfig, plotLayout } from '@/shared/utils/plotLayout';

import { buildLeadTimeTraces } from './metricsTableUtils';
import type { MetricsTableData } from './useMetricsTableData';

import styles from './MetricsLeadTimePlot.module.css';

const CONFIG = plotConfig({
  displayModeBar: true,
  modeBarButtonsToRemove: ['pan2d', 'lasso2d', 'select2d'],
});

type MetricsLeadTimePlotProps = {
  data: MetricsTableData;
};

/** Step plot of the filtered, selected metrics against lead time. */
const MetricsLeadTimePlot = ({ data }: MetricsLeadTimePlotProps) => {
  const { headers, rows, groupByCount } = data;
  const plotRef = useRef<HTMLDivElement>(null);
  const traces = useMemo(
    () => buildLeadTimeTraces(headers, rows, groupByCount),
    [headers, rows, groupByCount]
  );
  const hasTraces = traces.length > 0;
  const scheme = usePlotScheme();

  usePlotResize(plotRef, hasTraces);

  useEffect(() => {
    const element = plotRef.current;
    if (!element || !hasTraces) return;
    // No title: the dock tab and view toggle already say what this is.
    const layout = plotLayout(scheme, {
      xaxis: { title: { text: 'Lead Time (hours)' }, type: 'linear' },
      yaxis: { title: { text: 'Metric Value' } },
      showlegend: true,
    });
    void Plotly.react(element, traces, layout, CONFIG).catch((error) => {
      console.error('MetricsLeadTimePlot: Failed to render plot', error);
    });
  }, [traces, hasTraces, scheme]);

  // Release Plotly's listeners and DOM when the plot goes away
  useEffect(() => {
    const element = plotRef.current;
    return () => {
      if (element) Plotly.purge(element);
    };
  }, [hasTraces]);

  if (!hasTraces) {
    return (
      <Center h="100%">
        <Text size="sm" c="dimmed">
          No metrics to plot. Check the selected metrics and filters.
        </Text>
      </Center>
    );
  }

  return (
    <div className={styles.root}>
      <div ref={plotRef} className={styles.plot} />
    </div>
  );
};

export default MetricsLeadTimePlot;
