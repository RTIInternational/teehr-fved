import { FORECAST_DASHBOARD_DEFAULTS } from '@/config/dashboardDefaults';
import { createScopedStore } from '@/shared/stores/createScopedStore';
import type { MapLocation } from '@/shared/types/locations';
import type { MapFilters } from '@/shared/types/maps';
import type { TimeseriesFilters } from '@/shared/types/timeseries';

// Dynamic date helpers - returns dates for 10 days ago through today
const getTenDaysAgo = () => {
  const date = new Date();
  date.setDate(date.getDate() - 10);
  return date.toISOString().slice(0, 16); // Format: YYYY-MM-DDTHH:MM
};

const getToday = () => {
  const date = new Date();
  return date.toISOString().slice(0, 16); // Format: YYYY-MM-DDTHH:MM
};

type StreamflowState = {
  mapFilters: MapFilters;
  timeseriesFilters: TimeseriesFilters;
  selectedLocation: MapLocation | null;
  /** Fills in the configuration and variable, and the forecasts', where none is picked yet. */
  initializeFilters: (defaults: { configuration: string | null; variable: string | null }) => void;
  updateMapFilters: (patch: Partial<MapFilters>) => void;
  updateTimeseriesFilters: (patch: Partial<TimeseriesFilters>) => void;
  selectLocation: (location: MapLocation | null) => void;
};

/** The streamflow view's selections, for as long as the view is shown. */
export const { Provider: StreamflowStoreProvider, useStore: useStreamflowStore } =
  createScopedStore<StreamflowState>('useStreamflowStore', (set) => ({
    mapFilters: {
      configuration: null,
      variable: null,
      metricName: 'relative_bias',
    },

    // Forecast-specific defaults
    timeseriesFilters: {
      primary: {
        variables: [FORECAST_DASHBOARD_DEFAULTS.preferredObservationsVariable],
        start_date: getTenDaysAgo(),
        end_date: getToday(),
        duration: FORECAST_DASHBOARD_DEFAULTS.preferredObservationsDuration,
      },
      secondary: {
        configurations: [], // Array for multi-select
        variables: [],
        reference_start_date: getTenDaysAgo(),
        reference_end_date: getToday(),
      },
    },

    selectedLocation: null,

    initializeFilters: ({ configuration, variable }) =>
      set((state) => ({
        mapFilters: {
          ...state.mapFilters,
          configuration: state.mapFilters.configuration ?? configuration,
          variable: state.mapFilters.variable ?? variable,
        },
        timeseriesFilters: {
          ...state.timeseriesFilters,
          secondary: {
            ...state.timeseriesFilters.secondary,
            configurations:
              state.timeseriesFilters.secondary.configurations.length > 0
                ? state.timeseriesFilters.secondary.configurations
                : configuration
                  ? [configuration]
                  : [],
            variables:
              state.timeseriesFilters.secondary.variables.length > 0
                ? state.timeseriesFilters.secondary.variables
                : variable
                  ? [variable]
                  : [],
          },
        },
      })),

    updateMapFilters: (patch) =>
      set((state) => {
        // Keep the forecast time series selections in sync with the map's
        // configuration and variable. primary.variables is NOT synced: it is
        // controlled only by the Observations dropdown.
        let secondary = state.timeseriesFilters.secondary;
        if (patch.configuration !== undefined) {
          secondary = {
            ...secondary,
            configurations: patch.configuration ? [patch.configuration] : [],
          };
        }
        if (patch.variable !== undefined) {
          secondary = { ...secondary, variables: patch.variable ? [patch.variable] : [] };
        }
        return {
          mapFilters: { ...state.mapFilters, ...patch },
          timeseriesFilters: { ...state.timeseriesFilters, secondary },
        };
      }),

    updateTimeseriesFilters: (patch) =>
      set((state) => ({
        timeseriesFilters: {
          primary: { ...state.timeseriesFilters.primary, ...patch.primary },
          secondary: { ...state.timeseriesFilters.secondary, ...patch.secondary },
        },
      })),

    selectLocation: (selectedLocation) => set({ selectedLocation }),
  }));
