import { useCallback } from 'react';

import { ActionTypes, useDashboard } from '../DashboardContext';
import { WATER_SUPPLY_SOURCES, getSource } from '../sources';

/**
 * The selected location's sources and the user's source and window picks,
 * shared by its forecasts and metrics so both show the same selection.
 *
 * @param sourceIds Forecast location IDs crosswalked to the site; they decide its sources.
 */
export const useSourceSelection = (sourceIds: string[]) => {
  const { state, dispatch } = useDashboard();
  const { sourcePrefixes, window: requestedWindow } = state;

  const sources = WATER_SUPPLY_SOURCES.filter((source) =>
    sourceIds.some((id) => getSource(id) === source)
  );
  const selectedSources = sources.filter(
    ({ prefix }) => sourcePrefixes === null || sourcePrefixes.includes(prefix)
  );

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

/** The requested window if `windowKeys` has it, else the first. */
export const resolveWindow = (requestedWindow: string | null, windowKeys: string[]) =>
  requestedWindow && windowKeys.includes(requestedWindow) ? requestedWindow : windowKeys[0];
