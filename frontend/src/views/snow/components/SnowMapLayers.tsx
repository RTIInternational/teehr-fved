import type { ErrorEvent } from 'maplibre-gl';
import { useEffect } from 'react';

import { useMap } from '@/core/map';

import { GriddedRasterLayer } from './GriddedRasterLayer';
import { OverlayLayers } from './OverlayLayers';
import { PointValueQuery } from './PointValueQuery';
import { PolygonLayer } from './PolygonLayer';

/** Everything the snow view draws on, or handles from, the shared map. */
export const SnowMapLayers = ({ onError }: { onError: (message: string) => void }) => {
  const map = useMap();

  // Tile and source errors (e.g. 404s where a dataset has no data) carry a
  // sourceId and are expected; only surface map-level failures.
  useEffect(() => {
    if (!map) return;
    const onMapError = (event: ErrorEvent & { sourceId?: string }) => {
      if (event.sourceId) return;
      onError(`Map error: ${event.error?.message || 'Unknown error'}`);
    };
    map.on('error', onMapError);
    return () => {
      map.off('error', onMapError);
    };
  }, [map, onError]);

  return (
    <>
      <OverlayLayers />
      <GriddedRasterLayer />
      <PolygonLayer />
      <PointValueQuery />
    </>
  );
};
