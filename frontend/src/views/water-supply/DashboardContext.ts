import { createContext, useContext, type Dispatch } from 'react';

import type { MapLocation } from '@/shared/types/locations';

export type DashboardState = {
  selectedLocation: MapLocation | null;
  /**
   * Sources picked for the selected location, by prefix, shared by its
   * forecasts and metrics. Null until the user picks: every source.
   */
  sourcePrefixes: string[] | null;
  /** Window picked for the selected location; null until the user picks. */
  window: string | null;
  error: string | null;
};

export const ActionTypes = {
  SELECT_LOCATION: 'SELECT_LOCATION',
  SET_SOURCES: 'SET_SOURCES',
  SET_WINDOW: 'SET_WINDOW',
  SET_ERROR: 'SET_ERROR',
  CLEAR_ERROR: 'CLEAR_ERROR',
} as const;

type DashboardAction =
  | { type: typeof ActionTypes.SELECT_LOCATION; payload: MapLocation | null }
  | { type: typeof ActionTypes.SET_SOURCES; payload: string[] }
  | { type: typeof ActionTypes.SET_WINDOW; payload: string }
  | { type: typeof ActionTypes.SET_ERROR; payload: string }
  | { type: typeof ActionTypes.CLEAR_ERROR };

export const initialState: DashboardState = {
  selectedLocation: null,
  sourcePrefixes: null,
  window: null,
  error: null,
};

export const reducer = (state: DashboardState, action: DashboardAction): DashboardState => {
  switch (action.type) {
    case ActionTypes.SELECT_LOCATION: {
      // A new location starts from its own sources and windows.
      const isSameLocation =
        state.selectedLocation?.primary_location_id === action.payload?.primary_location_id;
      return isSameLocation
        ? { ...state, selectedLocation: action.payload }
        : { ...state, selectedLocation: action.payload, sourcePrefixes: null, window: null };
    }
    case ActionTypes.SET_SOURCES:
      return { ...state, sourcePrefixes: action.payload };
    case ActionTypes.SET_WINDOW:
      return { ...state, window: action.payload };
    case ActionTypes.SET_ERROR:
      return { ...state, error: action.payload };
    case ActionTypes.CLEAR_ERROR:
      return { ...state, error: null };
    default:
      return state;
  }
};

type DashboardContextValue = {
  state: DashboardState;
  dispatch: Dispatch<DashboardAction>;
};

export const DashboardContext = createContext<DashboardContextValue | null>(null);

export const useDashboard = () => {
  const context = useContext(DashboardContext);
  if (!context) {
    throw new Error('useDashboard must be used within the water supply DashboardProvider');
  }
  return context;
};
