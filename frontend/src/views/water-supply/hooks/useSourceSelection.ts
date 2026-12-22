import { useCallback } from 'react';

import { WATER_SUPPLY_SOURCES, isSourceLocationId } from '../sources';
import { useWaterSupplyStore } from '../store';

/**
 * The selected location's sources and the user's source and window picks,
 * shared by its forecasts and metrics so both show the same selection. Picks
 * carry over to other locations; one with none of the picked sources shows
 * all of its own.
 *
 * @param sourceIds Forecast location IDs crosswalked to the site; they decide its sources.
 */
export const useSourceSelection = (sourceIds: string[]) => {
  const sourceKeys = useWaterSupplyStore((state) => state.sourceKeys);
  const requestedWindow = useWaterSupplyStore((state) => state.window);
  const storeSourceKeys = useWaterSupplyStore((state) => state.setSourceKeys);
  const setWindow = useWaterSupplyStore((state) => state.setWindow);

  const sources = WATER_SUPPLY_SOURCES.filter((source) =>
    sourceIds.some((id) => isSourceLocationId(source, id))
  );
  const pickedSources = sources.filter(({ key }) => sourceKeys?.includes(key));
  const selectedSources = pickedSources.length > 0 ? pickedSources : sources;

  const setSourceKeys = useCallback(
    (keys: string[]) => {
      // Keep at least one source.
      if (keys.length > 0) storeSourceKeys(keys);
    },
    [storeSourceKeys]
  );

  return { sources, selectedSources, setSourceKeys, requestedWindow, setWindow };
};

/** The window shown when none is requested: Apr-Jul, which every source forecasts. */
const DEFAULT_WINDOW = '0407';

/** The requested window if `windowKeys` has it, else Apr-Jul, else the first. */
export const resolveWindow = (requestedWindow: string | null, windowKeys: string[]) => {
  if (requestedWindow && windowKeys.includes(requestedWindow)) return requestedWindow;
  return windowKeys.includes(DEFAULT_WINDOW) ? DEFAULT_WINDOW : windowKeys[0];
};
