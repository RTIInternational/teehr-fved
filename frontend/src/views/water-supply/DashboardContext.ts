import { createContext, useContext, type Dispatch } from 'react';

import type { MapLocation } from '@/shared/types/locations';

export type DashboardState = {
  selectedLocation: MapLocation | null;
  error: string | null;
};

export const ActionTypes = {
  SELECT_LOCATION: 'SELECT_LOCATION',
  SET_ERROR: 'SET_ERROR',
  CLEAR_ERROR: 'CLEAR_ERROR',
} as const;

type DashboardAction =
  | { type: typeof ActionTypes.SELECT_LOCATION; payload: MapLocation | null }
  | { type: typeof ActionTypes.SET_ERROR; payload: string }
  | { type: typeof ActionTypes.CLEAR_ERROR };

export const initialState: DashboardState = {
  selectedLocation: null,
  error: null,
};

export const reducer = (state: DashboardState, action: DashboardAction): DashboardState => {
  switch (action.type) {
    case ActionTypes.SELECT_LOCATION:
      return { ...state, selectedLocation: action.payload };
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
