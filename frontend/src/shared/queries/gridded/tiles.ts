import { useQuery } from '@tanstack/react-query';

import { discoverPolygonLayers, getTileJson, getTilesLegend } from '@/shared/api/gridded/tiles';

export const usePolygonLayers = () =>
  useQuery({
    queryKey: ['polygons'],
    queryFn: () => discoverPolygonLayers(),
    select: (data) => data.items,
  });

const fetchTilesLegend = async (
  datasetId: string | null | undefined,
  variable: string | null | undefined,
  colorRamp: string,
  min: number,
  max: number
) => {
  if (!datasetId || !variable) {
    throw new Error('Dataset and variable required to retrieve the legend');
  }

  return getTilesLegend(datasetId, variable, colorRamp, min, max);
};

export const useTilesLegend = (
  datasetId: string | null | undefined,
  variable: string | null | undefined,
  colorRamp: string,
  min: number,
  max: number
) =>
  useQuery({
    queryKey: ['gridded', datasetId, 'legend', variable, colorRamp, min, max],
    queryFn: () => fetchTilesLegend(datasetId, variable, colorRamp, min, max),
    enabled: !!datasetId && !!variable,
    // Keep the current bar while a new range or ramp loads, but never another variable's
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === datasetId && previousQuery?.queryKey[3] === variable
        ? previous
        : undefined,
  });

const fetchTileJson = async (
  datasetId: string | null | undefined,
  variable: string | null | undefined
) => {
  if (!datasetId || !variable) {
    throw new Error('Dataset and variable required to retrieve the extent');
  }

  return getTileJson(datasetId, variable);
};

/** A dataset's extent in lat/lon ([west, south, east, north]), from its TileJSON; null if it has none. */
export const useDatasetBounds = (
  datasetId: string | null | undefined,
  variable: string | null | undefined
) =>
  useQuery({
    queryKey: ['gridded', datasetId, 'tilejson', variable],
    queryFn: () => fetchTileJson(datasetId, variable),
    enabled: !!datasetId && !!variable,
    select: (data) => data.bounds ?? null,
  });
