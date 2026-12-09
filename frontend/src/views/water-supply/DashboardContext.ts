import { createContext, useContext, type Dispatch } from 'react';

import type { MapLocation } from '@/shared/types/locations';

import type { MetricKey } from './utils/metrics';

export type MetricsViewMode = 'chart' | 'table';

export type DashboardState = {
  selectedLocation: MapLocation | null;
  /*
   * The user's picks, shared by the forecasts and metrics panels and kept
   * across locations; each panel falls back where a location lacks a pick.
   */
  /** Sources by prefix; null until the user picks: every source. */
  sourcePrefixes: string[] | null;
  /** Null until the user picks: the first window. */
  window: string | null;
  metricKey: MetricKey;
  metricsViewMode: MetricsViewMode;
  error: string | null;
};

export const ActionTypes = {
  SELECT_LOCATION: 'SELECT_LOCATION',
  SET_SOURCES: 'SET_SOURCES',
  SET_WINDOW: 'SET_WINDOW',
  SET_METRIC: 'SET_METRIC',
  SET_METRICS_VIEW_MODE: 'SET_METRICS_VIEW_MODE',
  SET_ERROR: 'SET_ERROR',
  CLEAR_ERROR: 'CLEAR_ERROR',
} as const;

type DashboardAction =
  | { type: typeof ActionTypes.SELECT_LOCATION; payload: MapLocation | null }
  | { type: typeof ActionTypes.SET_SOURCES; payload: string[] }
  | { type: typeof ActionTypes.SET_WINDOW; payload: string }
  | { type: typeof ActionTypes.SET_METRIC; payload: MetricKey }
  | { type: typeof ActionTypes.SET_METRICS_VIEW_MODE; payload: MetricsViewMode }
  | { type: typeof ActionTypes.SET_ERROR; payload: string }
  | { type: typeof ActionTypes.CLEAR_ERROR };

export const initialState: DashboardState = {
  selectedLocation: null,
  sourcePrefixes: null,
  window: null,
  metricKey: 'kge',
  metricsViewMode: 'chart',
  error: null,
};

export const reducer = (state: DashboardState, action: DashboardAction): DashboardState => {
  switch (action.type) {
    case ActionTypes.SELECT_LOCATION:
      return { ...state, selectedLocation: action.payload };
    case ActionTypes.SET_SOURCES:
      return { ...state, sourcePrefixes: action.payload };
    case ActionTypes.SET_WINDOW:
      return { ...state, window: action.payload };
    case ActionTypes.SET_METRIC:
      return { ...state, metricKey: action.payload };
    case ActionTypes.SET_METRICS_VIEW_MODE:
      return { ...state, metricsViewMode: action.payload };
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
