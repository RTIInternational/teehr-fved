import Plotly from 'plotly.js-dist-min';
import { useEffect, useRef } from 'react';

import { usePlotResize } from '@/shared/hooks/usePlotResize';
import { usePlotScheme } from '@/shared/hooks/usePlotScheme';
import { PLOT_THEMES, plotConfig, plotLayout, type PlotScheme } from '@/shared/utils/plotLayout';

import { WATER_SUPPLY_SOURCES, getSourceColor, type WaterSupplySource } from '../sources';
import {
  FEW_WATER_YEARS,
  ISSUE_MONTHS,
  issueLabel,
  type IssueMonthMetrics,
  type MetricDefinition,
} from '../utils/metrics';

export type MetricsChartSeries = {
  source: WaterSupplySource;
  /** The window's metrics by issue month. */
  byIssueMonth: Map<number, IssueMonthMetrics>;
};

type WaterSupplyMetricsChartProps = {
  series: MetricsChartSeries[];
  metric: MetricDefinition;
};

const sourceTrace = (
  { source, byIssueMonth }: MetricsChartSeries,
  metric: MetricDefinition,
  scheme: PlotScheme
): Partial<Plotly.PlotData> => {
  const points = ISSUE_MONTHS.map((month) => {
    const metrics = byIssueMonth.get(month);
    return { month, metrics, value: metrics?.[metric.key] ?? null };
  });
  const isBelowFloor = (value: number | null) =>
    value !== null && metric.floor !== undefined && value < metric.floor;
  const color = getSourceColor(source, scheme);

  return {
    type: 'scatter',
    mode: 'lines+markers',
    name: source.label,
    legendrank: WATER_SUPPLY_SOURCES.indexOf(source) + 1,
    x: points.map(({ month }) => issueLabel(month)),
    y: points.map(({ value }) => (isBelowFloor(value) ? metric.floor! : value)),
    line: { color, width: 2 },
    marker: {
      size: 8,
      // Hollow where few water years are pooled.
      color: points.map(({ metrics }) =>
        metrics && metrics.count < FEW_WATER_YEARS ? 'rgba(0, 0, 0, 0)' : color
      ),
      line: { color, width: 2 },
      symbol: points.map(({ value }) => (isBelowFloor(value) ? 'triangle-down' : 'circle')),
    },
    customdata: points.map(({ metrics, value }) => [
      value === null ? (metrics ? 'not computed' : 'no forecasts') : metric.format(value),
      metrics?.count ?? 0,
    ]),
    hovertemplate: `${source.label}, %{x} issue<br>${metric.label}: %{customdata[0]}<br>%{customdata[1]} water years<extra></extra>`,
  };
};

/**
 * One metric of each source's forecasts by issue month, through the water
 * year, with a dashed line at a perfect score.
 */
export const WaterSupplyMetricsChart = ({ series, metric }: WaterSupplyMetricsChartProps) => {
  const plotRef = useRef<HTMLDivElement>(null);
  usePlotResize(plotRef);
  const scheme = usePlotScheme();

  useEffect(() => {
    const element = plotRef.current;
    if (!element) return;

    const layout = plotLayout(scheme, {
      hovermode: 'closest',
      showlegend: series.length > 1,
      xaxis: {
        type: 'category',
        categoryorder: 'array',
        categoryarray: ISSUE_MONTHS.map(issueLabel),
        title: { text: 'Issue date' },
      },
      yaxis: {
        title: { text: metric.axisTitle },
        ...(metric.key === 'rmse' && { rangemode: 'tozero', tickformat: ',.0f' }),
        ...(metric.key === 'relativeBias' && { tickformat: '.0%' }),
        // Room below the floor for its markers; autoscaled above.
        ...(metric.floor !== undefined && { autorangeoptions: { minallowed: metric.floor - 0.1 } }),
      },
      shapes: [
        {
          type: 'line',
          xref: 'paper',
          x0: 0,
          x1: 1,
          y0: metric.perfect,
          y1: metric.perfect,
          line: { color: PLOT_THEMES[scheme].muted, width: 1, dash: 'dash' },
        },
      ],
    });

    Plotly.react(
      element,
      series.map((entry) => sourceTrace(entry, metric, scheme)),
      layout,
      plotConfig({ displayModeBar: 'hover' })
    ).catch((error) => console.error('WaterSupplyMetricsChart: Failed to render plot', error));
  }, [series, metric, scheme]);

  // Release Plotly's listeners and DOM when the chart goes away.
  useEffect(() => {
    const element = plotRef.current;
    return () => {
      if (element) Plotly.purge(element);
    };
  }, []);

  return <div ref={plotRef} style={{ width: '100%', height: '100%' }} />;
};
