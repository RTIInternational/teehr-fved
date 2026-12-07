import { useQueries, useQuery } from '@tanstack/react-query';

import { MAX_TIMESERIES_POINTS } from '@/shared/api/gridded/client';
import { fetchGriddedEdrPoint, fetchGriddedEdrTimeseries } from '@/shared/api/gridded/edr';
import { teehrMapping, type VariableAttrs } from '@/shared/api/gridded/variableAttrs';
import type { DatasetTimeseries } from '@/shared/types/gridded/edr';
import { spanStart, type TimeseriesSpan } from '@/shared/utils/timeseriesSpans';

import { timestepsQueryOptions } from './timesteps';
import { variableAttrsQueryOptions } from './variableAttrs';
import { variablesQueryOptions } from './variables';

type EdrTimeseriesArgs = {
  datasets: string[];
  // The teehr name of the variable to plot; each dataset plots its own variable with that name
  teehrVariable: string | null;
  // A span back from the anchor, the same for every dataset; else the picked dates
  span: TimeseriesSpan | null;
  start_date: string | null;
  end_date: string | null;
  lon?: number;
  lat?: number;
  // End of the span: the map's date when the point was clicked
  anchor?: string;
};

// noData: nothing to plot (no such variable, or no data in the span), so the dataset is left off
type SeriesPlan = {
  variable: string | null;
  start?: string;
  end?: string;
  skipped?: string;
  noData?: boolean;
};

// datetime-local values omit seconds; dataset timestamps include them
const withSeconds = (value: string) => (value.length === 16 ? `${value}:00` : value);

const planSeries = (
  datasetId: string,
  variables: string[],
  attrs: VariableAttrs | undefined,
  timesteps: string[],
  teehrVariable: string | null,
  span: TimeseriesSpan | null,
  startDate: string | null,
  endDate: string | null,
  anchor: string | undefined
): SeriesPlan => {
  const variable =
    variables.find((v) => teehrMapping(v, attrs?.[v]).variable === teehrVariable) ?? null;
  if (!variable || timesteps.length === 0) return { variable, noData: true };

  const first = timesteps[0];
  const last = timesteps[timesteps.length - 1];
  const end = span ? (anchor ?? last) : endDate ? withSeconds(endDate) : last;
  const start = span ? spanStart(end, span) : startDate ? withSeconds(startDate) : first;

  const steps = timesteps.filter((t) => t >= start && t <= end).length;
  if (steps === 0) return { variable, noData: true };
  if (steps > MAX_TIMESERIES_POINTS) {
    return {
      variable,
      skipped: `${datasetId}: span covers ${steps.toLocaleString()} steps; max ${MAX_TIMESERIES_POINTS.toLocaleString()}`,
    };
  }
  return { variable, start, end };
};

export const useEdrTimeseries = ({
  datasets,
  teehrVariable,
  lon,
  lat,
  span,
  start_date,
  end_date,
  anchor,
}: EdrTimeseriesArgs): DatasetTimeseries[] => {
  const variables = useQueries({ queries: datasets.map((ds) => variablesQueryOptions(ds)) });
  const attrs = useQueries({ queries: datasets.map((ds) => variableAttrsQueryOptions(ds)) });
  const timesteps = useQueries({ queries: datasets.map((ds) => timestepsQueryOptions(ds)) });
  const plans = datasets.map((ds, i) =>
    planSeries(
      ds,
      variables[i].data ?? [],
      attrs[i].data,
      timesteps[i].data ?? [],
      teehrVariable,
      span,
      start_date,
      end_date,
      anchor
    )
  );

  const series = useQueries({
    queries: datasets.map((ds, i) => {
      const { variable, start, end } = plans[i];
      return {
        queryKey: ['gridded', 'edrTimeseries', ds, variable, lon, lat, start, end],
        queryFn: () => fetchGriddedEdrTimeseries(ds, variable!, lon!, lat!, start!, end!),
        enabled: variable != null && start != null && end != null && lon != null && lat != null,
      };
    }),
  });

  return datasets.map((datasetId, i) => ({
    datasetId,
    variable: plans[i].variable,
    data: series[i].data,
    error: (variables[i].error ?? attrs[i].error ?? timesteps[i].error ?? series[i].error)?.message,
    skipped: plans[i].skipped,
    noData: plans[i].noData,
    isLoading:
      variables[i].isLoading || attrs[i].isLoading || timesteps[i].isLoading || series[i].isLoading,
  }));
};

export type EdrPointArgs = {
  dataset: string;
  variable: string;
  timestep: string;
  lon: number;
  lat: number;
};

/** The gridded value at one point and timestep, in the variable's stored units. */
export const useEdrPointValue = ({ dataset, variable, timestep, lon, lat }: EdrPointArgs) =>
  useQuery({
    queryKey: ['gridded', 'edrPoint', dataset, variable, timestep, lon, lat],
    queryFn: () => fetchGriddedEdrPoint(dataset, variable, timestep, lon, lat),
    // Shown in a popup the user is waiting on; fail fast rather than retry for seconds.
    retry: 1,
  });
