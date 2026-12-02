import Plotly from 'plotly.js-dist-min';
import { useEffect, useRef } from 'react';

import { usePlotResize } from '@/shared/hooks/usePlotResize';
import { plotConfig, plotLayout } from '@/shared/utils/plotLayout';
import { BRAND_COLORS } from '@/theme';

import { memberExceedance, type ForecastWindow, type VolumePoint } from '../utils/volumes';

const OBSERVED_COLOR = '#000000';
const MIN_MAX_COLOR = '#868e96';
const BAND_OPACITY = [0.15, 0.3];

const brandRgba = (opacity: number) => {
  const hex = BRAND_COLORS.primary;
  const [r, g, b] = [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16));
  return `rgba(${r}, ${g}, ${b}, ${opacity})`;
};

const exceedanceLabel = (member: string) => {
  if (member === 'max') return 'Max';
  if (member === 'min') return 'Min';
  const exceedance = memberExceedance(member);
  return exceedance === null ? member : `${exceedance}% exceedance`;
};

const hover = (label: string) => `${label}: %{y:,.0f} KAF<extra></extra>`;

const line = (points: VolumePoint[]) => ({
  x: points.map((point) => point.date),
  y: points.map((point) => point.kaf),
});

/**
 * Members paired into exceedance bands, outermost first: p10 with p90, then
 * p25 with p75. `high` is the lower-exceedance (wetter) member.
 */
const memberBands = (members: string[]) => {
  const byExceedance = new Map(
    members.flatMap((member) => {
      const exceedance = memberExceedance(member);
      return exceedance === null || member === 'min' || member === 'max'
        ? []
        : [[exceedance, member] as const];
    })
  );
  return [...byExceedance.keys()]
    .filter((exceedance) => exceedance < 50 && byExceedance.has(100 - exceedance))
    .sort((a, b) => a - b)
    .map((exceedance) => ({
      high: byExceedance.get(exceedance)!,
      low: byExceedance.get(100 - exceedance)!,
      label: `${exceedance}–${100 - exceedance}% exceedance`,
    }));
};

const buildTraces = ({ members, observedTotal, observedToDate }: ForecastWindow) => {
  const traces: Partial<Plotly.PlotData>[] = [];
  const memberNames = Object.keys(members);
  const bands = memberBands(memberNames);
  const banded = new Set(bands.flatMap(({ high, low }) => [high, low]));

  bands.forEach(({ high, low, label }, index) => {
    const fillcolor = brandRgba(BAND_OPACITY[Math.min(index, BAND_OPACITY.length - 1)]);
    traces.push(
      {
        ...line(members[low]),
        type: 'scatter',
        mode: 'lines',
        line: { width: 0, color: fillcolor },
        legendgroup: label,
        showlegend: false,
        hovertemplate: hover(exceedanceLabel(low)),
      },
      {
        ...line(members[high]),
        type: 'scatter',
        mode: 'lines',
        line: { width: 0, color: fillcolor },
        fill: 'tonexty',
        fillcolor,
        name: label,
        legendgroup: label,
        hovertemplate: hover(exceedanceLabel(high)),
      }
    );
  });

  // Members outside a band: the median, min and max, and any unpaired percentile
  memberNames
    .filter((member) => !banded.has(member))
    .sort((a, b) => (memberExceedance(a) ?? 0) - (memberExceedance(b) ?? 0))
    .forEach((member) => {
      const isMedian = member === 'p50';
      const isMinMax = member === 'min' || member === 'max';
      traces.push({
        ...line(members[member]),
        type: 'scatter',
        mode: 'lines',
        name: isMedian
          ? 'Median (50% exceedance)'
          : isMinMax
            ? 'Min / max'
            : exceedanceLabel(member),
        legendgroup: isMinMax ? 'min-max' : member,
        showlegend: !isMinMax || member === 'max' || !memberNames.includes('max'),
        line: isMedian
          ? { color: BRAND_COLORS.primary, width: 2.5 }
          : isMinMax
            ? { color: MIN_MAX_COLOR, width: 1, dash: 'dot' }
            : { color: BRAND_COLORS.primary, width: 1, dash: 'dash' },
        hovertemplate: hover(exceedanceLabel(member)),
      });
    });

  if (observedToDate.length > 0) {
    traces.push({
      ...line(observedToDate),
      type: 'scatter',
      mode: 'lines+markers',
      name: 'Observed to date',
      line: { color: OBSERVED_COLOR, width: 2 },
      marker: { size: 6 },
      hovertemplate: hover('Observed to date'),
    });
  }

  if (observedTotal !== null) {
    const dates = traces.flatMap((trace) => (trace.x as string[]) ?? []).sort();
    if (dates.length > 0) {
      traces.push({
        x: [dates[0], dates[dates.length - 1]],
        y: [observedTotal, observedTotal],
        type: 'scatter',
        mode: 'lines',
        name: 'Observed total',
        line: { color: OBSERVED_COLOR, width: 1.5, dash: 'dash' },
        hovertemplate: hover('Observed total'),
      });
    }
  }

  return traces;
};

type WaterSupplyChartProps = {
  forecastWindow: ForecastWindow;
};

/**
 * How a window's volume forecast changed over the season: forecasts by issue
 * date as exceedance bands, with the observed total and volume to date.
 */
export const WaterSupplyChart = ({ forecastWindow }: WaterSupplyChartProps) => {
  const plotRef = useRef<HTMLDivElement>(null);
  usePlotResize(plotRef);

  useEffect(() => {
    const element = plotRef.current;
    if (!element) return;

    const layout = plotLayout({
      hovermode: 'x unified',
      xaxis: { type: 'date', title: { text: 'Date' } },
      yaxis: { title: { text: 'Volume (KAF)' }, rangemode: 'tozero', tickformat: ',.0f' },
    });

    Plotly.react(
      element,
      buildTraces(forecastWindow),
      layout,
      plotConfig({ displayModeBar: 'hover' })
    ).catch((error) => console.error('WaterSupplyChart: Failed to render plot', error));
  }, [forecastWindow]);

  // Release Plotly's listeners and DOM when the chart goes away.
  useEffect(() => {
    const element = plotRef.current;
    return () => {
      if (element) Plotly.purge(element);
    };
  }, []);

  return <div ref={plotRef} style={{ width: '100%', height: '100%' }} />;
};
