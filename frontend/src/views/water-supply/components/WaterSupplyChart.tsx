import Plotly from 'plotly.js-dist-min';
import { useEffect, useEffectEvent, useRef } from 'react';

import { usePlotResize } from '@/shared/hooks/usePlotResize';
import { usePlotScheme } from '@/shared/hooks/usePlotScheme';
import { PLOT_THEMES, plotConfig, plotLayout, type PlotScheme } from '@/shared/utils/plotLayout';

import { WATER_SUPPLY_SOURCES, getSourceColor, type WaterSupplySource } from '../sources';
import { memberExceedance, type ForecastWindow, type VolumePoint } from '../utils/volumes';

/**
 * Band opacities, outermost first, and when sources are compared (low enough
 * that overlaps stay readable). About 1.5x in dark mode, where a faint fill
 * barely separates from the background.
 */
const BAND_OPACITY: Record<PlotScheme, { bands: number[]; compare: number }> = {
  light: { bands: [0.15, 0.3], compare: 0.12 },
  dark: { bands: [0.22, 0.4], compare: 0.18 },
};
/** Sources issuing at most this often get a marker at each issue. */
const MARKER_MAX_ISSUES = 24;

export type ChartSeries = {
  source: WaterSupplySource;
  forecastWindow: ForecastWindow;
};

type Trace = Partial<Plotly.PlotData>;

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

type Band = ReturnType<typeof memberBands>[number];

/** A band between two members: the low edge, then the high edge filled down to it. */
const bandTraces = (
  members: Record<string, VolumePoint[]>,
  band: Band,
  fillcolor: string,
  legend: { name: string; group: string; show: boolean },
  hoverPrefix = ''
): Trace[] => [
  {
    ...line(members[band.low]),
    type: 'scatter',
    mode: 'lines',
    line: { width: 0, color: fillcolor },
    legendgroup: legend.group,
    showlegend: false,
    hovertemplate: hover(`${hoverPrefix}${exceedanceLabel(band.low)}`),
  },
  {
    ...line(members[band.high]),
    type: 'scatter',
    mode: 'lines',
    line: { width: 0, color: fillcolor },
    fill: 'tonexty',
    fillcolor,
    name: legend.name,
    legendgroup: legend.group,
    showlegend: legend.show,
    hovertemplate: hover(`${hoverPrefix}${exceedanceLabel(band.high)}`),
  },
];

const medianMode = (points: VolumePoint[]) =>
  points.length <= MARKER_MAX_ISSUES ? 'lines+markers' : 'lines';

/** One source in full detail: every band, the median, min/max and any other member. */
const detailedForecastTraces = (
  { source, forecastWindow: { members } }: ChartSeries,
  scheme: PlotScheme
) => {
  const traces: Trace[] = [];
  const memberNames = Object.keys(members);
  const bands = memberBands(memberNames);
  const banded = new Set(bands.flatMap(({ high, low }) => [high, low]));

  bands.forEach((band, index) => {
    const { bands: opacities } = BAND_OPACITY[scheme];
    const opacity = opacities[Math.min(index, opacities.length - 1)];
    traces.push(
      ...bandTraces(members, band, getSourceColor(source, scheme, opacity), {
        name: band.label,
        group: band.label,
        show: true,
      })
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
        mode: isMedian ? medianMode(members[member]) : 'lines',
        name: isMedian
          ? 'Median (50% exceedance)'
          : isMinMax
            ? 'Min / max'
            : exceedanceLabel(member),
        legendgroup: isMinMax ? 'min-max' : member,
        showlegend: !isMinMax || member === 'max' || !memberNames.includes('max'),
        line: isMedian
          ? { color: getSourceColor(source, scheme), width: 2.5 }
          : isMinMax
            ? { color: PLOT_THEMES[scheme].muted, width: 1, dash: 'dot' }
            : { color: getSourceColor(source, scheme), width: 1, dash: 'dash' },
        marker: { size: 5 },
        hovertemplate: hover(exceedanceLabel(member)),
      });
    });

  return traces;
};

/**
 * One of several sources: its median, in the source's color, and its
 * outermost band only if it is the focused source, so any number of sources
 * stays readable. Its traces share one legend entry, which focuses it.
 */
const comparedForecastTraces = (
  { source, forecastWindow: { members } }: ChartSeries,
  focused: boolean,
  scheme: PlotScheme
) => {
  const traces: Trace[] = [];
  const [outerBand] = memberBands(Object.keys(members));
  const legend = { name: source.label, group: source.prefix };
  // A fixed legend position per source, whatever order the traces are drawn in.
  const legendrank = WATER_SUPPLY_SOURCES.indexOf(source) + 1;

  if (focused && outerBand) {
    traces.push(
      ...bandTraces(
        members,
        outerBand,
        getSourceColor(source, scheme, BAND_OPACITY[scheme].compare),
        // The median carries the legend entry when there is one.
        { ...legend, show: !members.p50 },
        `${source.label} `
      ).map((trace) => ({ ...trace, legendrank }))
    );
  }
  if (members.p50) {
    traces.push({
      ...line(members.p50),
      type: 'scatter',
      mode: medianMode(members.p50),
      name: legend.name,
      legendgroup: legend.group,
      legendrank,
      line: { color: getSourceColor(source, scheme), width: focused ? 2.5 : 1.5 },
      marker: { size: focused ? 5 : 4 },
      hovertemplate: hover(`${source.label} median`),
    });
  }
  return traces;
};

/** Observed volume to date and window total of the `observed` series, in the scheme's observed color. */
const observedTraces = (
  observed: ChartSeries | null,
  dateRange: [string, string] | null,
  scheme: PlotScheme
) => {
  if (!observed) return [];
  const [observedColor] = PLOT_THEMES[scheme].observed;
  const {
    source,
    forecastWindow: { observedToDate, observedTotal },
  } = observed;
  const traces: Trace[] = [];
  if (observedToDate.length > 0) {
    traces.push({
      ...line(observedToDate),
      type: 'scatter',
      mode: 'lines+markers',
      name: `Observed to date (${source.label})`,
      line: { color: observedColor, width: 2 },
      marker: { size: 6 },
      hovertemplate: hover(`Observed to date (${source.label})`),
    });
  }
  // The total is a horizontal line across everything else on the chart.
  if (observedTotal !== null && dateRange) {
    traces.push({
      x: dateRange,
      y: [observedTotal, observedTotal],
      type: 'scatter',
      mode: 'lines',
      name: `Observed total (${source.label})`,
      line: { color: observedColor, width: 1.5, dash: 'dash' },
      hovertemplate: hover(`Observed total (${source.label})`),
    });
  }
  return traces;
};

const buildTraces = (
  series: ChartSeries[],
  observed: ChartSeries | null,
  focusedPrefix: string | null,
  scheme: PlotScheme
) => {
  // The focused source is drawn last, so its band and median sit on top.
  const forecastTraces =
    series.length === 1
      ? detailedForecastTraces(series[0], scheme)
      : [...series]
          .sort(
            (a, b) =>
              Number(a.source.prefix === focusedPrefix) - Number(b.source.prefix === focusedPrefix)
          )
          .flatMap((entry) =>
            comparedForecastTraces(entry, entry.source.prefix === focusedPrefix, scheme)
          );

  const dates = [...forecastTraces, ...observedTraces(observed, null, scheme)]
    .flatMap((trace) => (trace.x as string[] | undefined) ?? [])
    .sort();
  const dateRange: [string, string] | null =
    dates.length > 0 ? [dates[0], dates[dates.length - 1]] : null;

  return [...forecastTraces, ...observedTraces(observed, dateRange, scheme)];
};

type WaterSupplyChartProps = {
  /** The forecasts to plot: one source in full detail, or several compared. */
  series: ChartSeries[];
  /** The series whose observations to plot, if any. */
  observed: ChartSeries | null;
  /** When comparing, the source whose band is shown, by prefix; null for none. */
  focusedPrefix: string | null;
  /** Called with a source's prefix when its legend entry is clicked. */
  onSourceClick: (prefix: string) => void;
};

/**
 * How a window's volume forecast changed over the season: forecasts by issue
 * date as exceedance bands, with the observed total and volume to date. One
 * source is drawn in full detail; several are each reduced to their median, in
 * their own color, with the 10–90% band of the focused one.
 */
export const WaterSupplyChart = ({
  series,
  observed,
  focusedPrefix,
  onSourceClick,
}: WaterSupplyChartProps) => {
  const plotRef = useRef<HTMLDivElement>(null);
  usePlotResize(plotRef);
  const scheme = usePlotScheme();
  const handleSourceClick = useEffectEvent((prefix: string) => onSourceClick(prefix));

  useEffect(() => {
    const element = plotRef.current;
    if (!element) return;

    const layout = plotLayout(scheme, {
      hovermode: 'x unified',
      xaxis: { type: 'date', title: { text: 'Date' } },
      yaxis: { title: { text: 'Volume (KAF)' }, rangemode: 'tozero', tickformat: ',.0f' },
    });

    const sourcePrefixes = new Set<string>(series.map(({ source }) => source.prefix));
    // A source's legend entry focuses it instead of hiding it; the panel's
    // source chips decide which sources are shown. Other entries toggle as usual.
    const onLegendClick = (event: Plotly.LegendClickEvent) => {
      const group = (event.data[event.curveNumber] as Partial<Plotly.PlotData>).legendgroup;
      if (series.length < 2 || !group || !sourcePrefixes.has(group)) return true;
      handleSourceClick(group);
      return false;
    };

    let active = true;
    Plotly.react(
      element,
      buildTraces(series, observed, focusedPrefix, scheme),
      layout,
      plotConfig({ displayModeBar: 'hover' })
    )
      .then((plot) => {
        if (!active) return;
        plot.removeAllListeners('plotly_legendclick');
        plot.on('plotly_legendclick', onLegendClick);
      })
      .catch((error) => console.error('WaterSupplyChart: Failed to render plot', error));

    return () => {
      active = false;
    };
  }, [series, observed, focusedPrefix, scheme]);

  // Release Plotly's listeners and DOM when the chart goes away.
  useEffect(() => {
    const element = plotRef.current;
    return () => {
      if (element) Plotly.purge(element);
    };
  }, []);

  return <div ref={plotRef} style={{ width: '100%', height: '100%' }} />;
};
