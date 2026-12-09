import { useCallback } from 'react';

import { ActionTypes, useDashboard } from '../DashboardContext';
import { WATER_SUPPLY_SOURCES, getSource } from '../sources';

/**
 * The selected location's sources and the user's source and window picks,
 * shared by its forecasts and metrics so both show the same selection. Picks
 * carry over to other locations; one with none of the picked sources shows
 * all of its own.
 *
 * @param sourceIds Forecast location IDs crosswalked to the site; they decide its sources.
 */
export const useSourceSelection = (sourceIds: string[]) => {
  const { state, dispatch } = useDashboard();
  const { sourcePrefixes, window: requestedWindow } = state;

  const sources = WATER_SUPPLY_SOURCES.filter((source) =>
    sourceIds.some((id) => getSource(id) === source)
  );
  const pickedSources = sources.filter(({ prefix }) => sourcePrefixes?.includes(prefix));
  const selectedSources = pickedSources.length > 0 ? pickedSources : sources;

  const setSourcePrefixes = useCallback(
    (prefixes: string[]) => {
      // Keep at least one source.
      if (prefixes.length > 0) dispatch({ type: ActionTypes.SET_SOURCES, payload: prefixes });
    },
    [dispatch]
  );
  const setWindow = useCallback(
    (window: string) => dispatch({ type: ActionTypes.SET_WINDOW, payload: window }),
    [dispatch]
  );

  return { sources, selectedSources, setSourcePrefixes, requestedWindow, setWindow };
};

/** The window shown when none is requested: Apr-Jul, which every source forecasts. */
const DEFAULT_WINDOW = '0407';

/** The requested window if `windowKeys` has it, else Apr-Jul, else the first. */
export const resolveWindow = (requestedWindow: string | null, windowKeys: string[]) => {
  if (requestedWindow && windowKeys.includes(requestedWindow)) return requestedWindow;
  return windowKeys.includes(DEFAULT_WINDOW) ? DEFAULT_WINDOW : windowKeys[0];
};
