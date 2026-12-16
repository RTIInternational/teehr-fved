import { useQuery } from '@tanstack/react-query';

import { discoverPolygonLayers, getTileJson, getTilesLegend } from '@/shared/api/gridded/tiles';

export const usePolygonLayers = () =>
  useQuery({
    queryKey: ['polygons'],
    queryFn: () => discoverPolygonLayers(),
    select: (data) => data.items,
  });

// A gridded layer's tile style and its range, in the variable's stored units
type LegendStyle = { style: string; min: number; max: number };

const fetchTilesLegend = async (
  datasetId: string | null | undefined,
  variable: string | null | undefined,
  legendStyle: LegendStyle | null
) => {
  if (!datasetId || !variable || !legendStyle) {
    throw new Error('Dataset, variable and style required to retrieve the legend');
  }

  return getTilesLegend(datasetId, variable, legendStyle.style, legendStyle.min, legendStyle.max);
};

export const useTilesLegend = (
  datasetId: string | null | undefined,
  variable: string | null | undefined,
  legendStyle: LegendStyle | null
) =>
  useQuery({
    queryKey: [
      'gridded',
      datasetId,
      'legend',
      variable,
      legendStyle?.style,
      legendStyle?.min,
      legendStyle?.max,
    ],
    queryFn: () => fetchTilesLegend(datasetId, variable, legendStyle),
    enabled: !!datasetId && !!variable && !!legendStyle,
    // Keep the current bar while a new style loads, but never another variable's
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
