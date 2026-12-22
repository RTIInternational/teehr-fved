import { Center, List, Loader, Stack, Text } from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { IconDatabaseOff } from '@tabler/icons-react';
import { useQueries } from '@tanstack/react-query';
import Plotly from 'plotly.js-dist-min';
import { useEffect, useRef, useState } from 'react';

import { teehrMapping } from '@/shared/api/gridded/variableAttrs';
import FilterSidebarLayout from '@/shared/components/FilterSidebarLayout';
import { useFilterSidebar } from '@/shared/hooks/useFilterSidebar';
import { usePlotResize } from '@/shared/hooks/usePlotResize';
import { usePlotScheme } from '@/shared/hooks/usePlotScheme';
import { useDatasets } from '@/shared/queries/gridded/datasets';
import { useEdrTimeseries } from '@/shared/queries/gridded/edr';
import { usePolygonTimeseries } from '@/shared/queries/gridded/polygonTimeseries';
import {
  useVariableAttrs,
  variableAttrsQueryOptions,
} from '@/shared/queries/gridded/variableAttrs';
import type { GriddedTimeseriesFilters } from '@/shared/types/gridded/timeseries';
import { parseUtcTime, shortestStep } from '@/shared/utils/dates';
import { formatUnitName, formatVariableName } from '@/shared/utils/formatters';
import { seriesColor } from '@/shared/utils/plotColors';
import { PLOT_THEMES, plotConfig, plotLayout } from '@/shared/utils/plotLayout';

import { ActionTypes, timeseriesDatasets, useDashboard } from '../DashboardContext';
import { useCurrentTimestep } from '../hooks/useCurrentTimestep';
import { datasetLabel } from '../utils/datasetNames';
import { displayMapping, displayUnits } from '../utils/displayUnits';
import { waterYearExtent, waterYearOfDates } from '../utils/waterYears';
import GriddedTimeseriesControls from './GriddedTimeseriesControls';
import { GriddedTimeseriesRange } from './GriddedTimeseriesRange';

import styles from './GriddedTimeseriesPanel.module.css';

type PlotSeries = {
  name: string;
  variable: string;
  unit: string;
  times: string[];
  values: (number | null)[];
};

type PlotData = { plotted: PlotSeries[]; notes: string[]; isLoading: boolean };

// Break the line across missing steps: a gap longer than the series' shortest step gets a null
const withGaps = ({ times, values }: PlotSeries) => {
  const ms = times.map(parseUtcTime);
  const step = shortestStep(ms);
  const x: string[] = [];
  const y: (number | null)[] = [];
  times.forEach((time, i) => {
    if (i > 0 && ms[i] - ms[i - 1] > step) {
      x.push(new Date(ms[i - 1] + step).toISOString().slice(0, 19));
      y.push(null);
    }
    x.push(time);
    y.push(values[i]);
  });
  return { x, y };
};

const GriddedTimeseriesPanel = () => {
  const { state, dispatch } = useDashboard();
  const { mapFilters, clickedPoint, polygonQuery, timeseriesFilters } = state;
  const plotRef = useRef<HTMLDivElement>(null);
  const sidebar = useFilterSidebar();

  // A new map click or polygon load shows its plot, even where the filters cover it
  const request = clickedPoint ?? polygonQuery;
  const [lastRequest, setLastRequest] = useState(request);
  if (request !== lastRequest) {
    setLastRequest(request);
    if (request) sidebar.closeIfOverlay();
  }

  // Ranges end at the map's date and follow it. Waiting until it settles means stepping
  // through dates re-queries once, not on every step.
  const mapTimestep = useCurrentTimestep();
  const [rangeEnd] = useDebouncedValue(mapTimestep ?? undefined, 500);

  const updateTimeseriesFilters = (patch: Partial<GriddedTimeseriesFilters>) =>
    dispatch({ type: ActionTypes.UPDATE_TIMESERIES_FILTERS, payload: patch });

  const allDatasets = useDatasets();
  const datasets = timeseriesDatasets(timeseriesFilters, allDatasets.data);

  // Every dataset plots the map's variable, matched by its teehr name (e.g. iSnobal's
  // specific_mass for UA SWANN's SWE), once the map dataset's attributes load
  const mapVariable = mapFilters.variable;
  const mapVariableAttrs = useVariableAttrs(mapFilters.dataset);
  const teehrVariable =
    mapVariable && mapVariableAttrs.data
      ? teehrMapping(mapVariable, mapVariableAttrs.data[mapVariable]).variable
      : null;

  // Until these load there is nothing to query yet, rather than no data
  const inputsLoading = allDatasets.isLoading || mapVariableAttrs.isLoading;

  const series = useEdrTimeseries({
    ...timeseriesFilters,
    datasets,
    teehrVariable,
    lon: clickedPoint?.lon,
    lat: clickedPoint?.lat,
    anchor: rangeEnd,
  });
  const variableAttrs = useQueries({
    queries: datasets.map((ds) => variableAttrsQueryOptions(ds)),
  });
  // Mean areal values are in the warehouse under the variable's teehr name
  const polygonSeries = usePolygonTimeseries({
    ...timeseriesFilters,
    datasets,
    locationId: polygonQuery?.location_id,
    variable: teehrVariable,
    anchor: rangeEnd,
  });

  // Point and polygon queries plot through the same series shape, in the units the snow view shows
  const { plotted, notes, isLoading }: PlotData = polygonQuery
    ? {
        // Mean areal values are in teehr's units
        plotted: (polygonSeries.data ?? []).map((ts) => {
          const shown = displayUnits(ts.unit_name);
          return {
            name: datasetLabel(ts.configuration_name),
            variable: formatVariableName(ts.variable_name),
            unit: formatUnitName(shown.units),
            times: ts.timeseries.map((p) => p.value_time),
            values: ts.timeseries.map((p) => shown.convert(p.value)),
          };
        }),
        notes: polygonSeries.error ? [polygonSeries.error.message] : [],
        isLoading: inputsLoading || polygonSeries.isLoading,
      }
    : {
        plotted: series.flatMap((s, i) => {
          if (!s.data?.values.some((v) => v !== null)) return [];
          // Point values come from the repo in its stored units
          const mapping = displayMapping(
            teehrMapping(
              s.variable ?? '',
              s.variable ? variableAttrs[i]?.data?.[s.variable] : undefined
            )
          );
          return [
            {
              name: datasetLabel(s.datasetId),
              variable: formatVariableName(mapping.variable || undefined),
              unit: formatUnitName(mapping.units),
              ...s.data,
              values: s.data.values.map((v) => (v === null ? null : mapping.toDisplay(v))),
            },
          ];
        }),
        // Datasets with nothing to plot here are left off without a note
        notes: series.flatMap((s) =>
          s.noData || !(s.skipped ?? s.error)
            ? []
            : [`${datasetLabel(s.datasetId)}: ${s.skipped ?? s.error}`]
        ),
        isLoading: inputsLoading || series.some((s) => s.isLoading),
      };
  usePlotResize(plotRef, !!request && !isLoading && plotted.length > 0);
  const scheme = usePlotScheme();

  useEffect(() => {
    if (!plotRef.current || !request || plotted.length === 0) return;
    // A variable or unit every series shares labels the y axis; one that differs labels each series
    const shared = (key: 'variable' | 'unit') =>
      plotted.every((s) => s[key] === plotted[0][key]) ? plotted[0][key] : null;
    const sharedVariable = shared('variable');
    const sharedUnit = shared('unit');
    const yTitle = [sharedVariable, sharedUnit && `(${sharedUnit})`].filter(Boolean).join(' ');

    const traces = plotted.map((s, i) => ({
      ...withGaps(s),
      name:
        s.name +
        (sharedVariable === null ? ` · ${s.variable}` : '') +
        (sharedUnit === null && s.unit ? ` (${s.unit})` : ''),
      type: 'scatter',
      mode: 'lines+markers',
      connectgaps: false,
      marker: { size: 4 },
      line: { color: seriesColor(scheme, i) },
      hovertemplate:
        '<b>%{fullData.name}</b><br>' +
        'Date: %{x}<br>' +
        `${s.variable}: %{y}${s.unit ? ' ' + s.unit : ''}<br>` +
        '<extra></extra>',
    }));

    // A picked water year spans the axis whatever data it has, so years compare alike
    const waterYear = waterYearOfDates(timeseriesFilters.start_date, timeseriesFilters.end_date);
    const xRange = waterYear === null ? undefined : waterYearExtent(waterYear);

    // Only within the axis: a fixed water year's, else the plotted data's, since Plotly
    // would widen an autoranged axis to reach the line
    // Compared as times: the series' and the map's timestamps may be formatted differently
    const mapTime = mapTimestep ? parseUtcTime(mapTimestep) : NaN;
    const times = xRange
      ? xRange.map(parseUtcTime)
      : plotted.flatMap((s) => s.times.map(parseUtcTime));
    const showMapDate = times.some((t) => t <= mapTime) && times.some((t) => t >= mapTime);

    void Plotly.react(
      plotRef.current,
      traces as Partial<Plotly.ScatterData>[],
      // Plotly 3 dropped string titles; they must be `{ text }`.
      plotLayout(scheme, {
        xaxis: { title: { text: 'Time' }, type: 'date', ...(xRange && { range: xRange }) },
        // The map's date, so the plot and map visibly line up
        shapes: showMapDate
          ? [
              {
                type: 'line',
                xref: 'x',
                yref: 'paper',
                x0: mapTimestep,
                x1: mapTimestep,
                y0: 0,
                y1: 1,
                line: { color: PLOT_THEMES[scheme].muted, width: 1, dash: 'dot' },
              },
            ]
          : [],
        annotations: showMapDate
          ? [
              {
                xref: 'x',
                yref: 'paper',
                x: mapTimestep,
                y: 1,
                yanchor: 'bottom',
                text: 'Map date',
                showarrow: false,
                font: { size: 10, color: PLOT_THEMES[scheme].muted },
              },
            ]
          : [],
        yaxis: { title: { text: yTitle || 'Value' } },
        showlegend: true,
      }),
      plotConfig({ displayModeBar: false })
    );
  });

  const notesList = notes.length > 0 && (
    <List size="sm" c="dimmed" withPadding className={styles.notes}>
      {notes.map((note) => (
        <List.Item key={note}>{note}</List.Item>
      ))}
    </List>
  );

  let plotBody;
  if (!request) {
    plotBody = (
      <Center h="100%">
        <Text size="sm" c="dimmed">
          Click a point on the map, or load a time series for a selected polygon
        </Text>
      </Center>
    );
  } else if (isLoading) {
    plotBody = (
      <Stack h="100%" align="center" justify="center" gap="xs">
        <Loader />
        <Text size="sm" c="dimmed">
          Loading time series data...
        </Text>
      </Stack>
    );
  } else if (datasets.length === 0) {
    plotBody = (
      <Center h="100%">
        <Text size="sm" c="dimmed">
          No datasets selected. Choose datasets in the filters.
        </Text>
      </Center>
    );
  } else if (plotted.length === 0) {
    plotBody = (
      <Stack h="100%" align="center" justify="center" gap="xs">
        <IconDatabaseOff size={32} stroke={1.5} color="var(--mantine-color-dimmed)" />
        <Text fw={600} c="dimmed">
          No Data Available
        </Text>
        <Text size="sm" c="dimmed" ta="center">
          Adjust the datasets or time span in the filters.
        </Text>
        {notesList}
      </Stack>
    );
  } else {
    // Keyed so React never reuses this div for another state with Plotly's nodes still in it
    plotBody = (
      <div key="plot" className={styles.plot}>
        <div ref={plotRef} className={styles.plotArea} />
        {notesList}
      </div>
    );
  }

  return (
    <FilterSidebarLayout
      opened={sidebar.opened}
      onOpenedChange={sidebar.setOpened}
      filters={
        <GriddedTimeseriesControls
          timeseriesFilters={timeseriesFilters}
          updateTimeseriesFilters={updateTimeseriesFilters}
        />
      }
    >
      <div className={styles.panel}>
        <GriddedTimeseriesRange
          timeseriesFilters={timeseriesFilters}
          updateTimeseriesFilters={updateTimeseriesFilters}
          datasets={datasets}
        />
        <div className={styles.body}>{plotBody}</div>
      </div>
    </FilterSidebarLayout>
  );
};

export default GriddedTimeseriesPanel;
