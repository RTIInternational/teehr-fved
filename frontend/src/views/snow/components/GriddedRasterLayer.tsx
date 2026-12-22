import { useEffect } from 'react';

import { useMap } from '@/core/map';
import { buildGriddedTileUrl } from '@/shared/api/gridded/tiles';
import { ensureFreshToken } from '@/shared/auth/keycloak';

import { useCurrentTimestep } from '../hooks/useCurrentTimestep';
import { useGriddedStyle } from '../hooks/useGriddedStyle';
import { useSnowStore } from '../store';
import {
  RASTER_LAYER_ID,
  RASTER_SOURCE_ID,
  removeMapResources,
  snowBeforeId,
} from '../utils/layerOrder';

/** The selected dataset's raster tiles for the current timestep, in its variable's style. */
export const GriddedRasterLayer = () => {
  const map = useMap();
  const dataset = useSnowStore((state) => state.mapFilters.dataset);
  const variable = useSnowStore((state) => state.mapFilters.variable);
  const timestep = useCurrentTimestep();
  const griddedStyle = useGriddedStyle();
  const style = griddedStyle?.style;
  const min = griddedStyle?.min;
  const max = griddedStyle?.max;
  // High contrast skips the basemap blending, which tints the classes toward its colors
  const opacity = griddedStyle?.highContrast ? 1 : 0.8;

  useEffect(() => {
    if (!map || !dataset || !variable || !timestep || !style || min == null || max == null) return;

    const tileUrl = buildGriddedTileUrl(dataset, variable, timestep, style, min, max);
    let cancelled = false;

    // The shared transformRequest reads the current token synchronously, so
    // refresh it before the first tile request goes out.
    void ensureFreshToken().then(() => {
      if (cancelled) return;
      map.addSource(RASTER_SOURCE_ID, { type: 'raster', tiles: [tileUrl], tileSize: 256 });
      map.addLayer(
        {
          id: RASTER_LAYER_ID,
          type: 'raster',
          source: RASTER_SOURCE_ID,
          paint: { 'raster-opacity': opacity },
        },
        snowBeforeId(map, RASTER_LAYER_ID)
      );
    });

    return () => {
      cancelled = true;
      removeMapResources(map, [RASTER_LAYER_ID], [RASTER_SOURCE_ID]);
    };
  }, [map, dataset, variable, timestep, style, min, max, opacity]);

  return null;
};
