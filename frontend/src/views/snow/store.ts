import { createScopedStore } from '@/shared/stores/createScopedStore';
import type {
  ClickedPoint,
  MapFilters,
  PointQuery,
  PolygonQuery,
  SelectedLocation,
} from '@/shared/types/gridded/maps';
import type { PolygonFeatures } from '@/shared/types/gridded/tiles';
import type { GriddedTimeseriesFilters } from '@/shared/types/gridded/timeseries';
import { DEFAULT_TIMESERIES_SPAN } from '@/shared/utils/timeseriesSpans';

type PolygonFeaturesPayload = { features: PolygonFeatures; lngLat: ClickedPoint };

type SnowSelections = {
  mapFilters: MapFilters;
  activeOverlays: string[];
  activePolygonLayer: string | null;
  polygonFeatures: PolygonFeatures;
  polygonClickLngLat: ClickedPoint | null;
  selectedLocation: SelectedLocation | null;
  clickedPoint: PointQuery | null;
  polygonQuery: PolygonQuery | null;
  timeseriesFilters: GriddedTimeseriesFilters;
};

export const DEFAULT_TIMESERIES_FILTERS: GriddedTimeseriesFilters = {
  datasets: null,
  span: DEFAULT_TIMESERIES_SPAN,
  start_date: null,
  end_date: null,
};

// Datasets in the point or polygon query: those checked, else all of them
export const timeseriesDatasets = (filters: GriddedTimeseriesFilters, allDatasets: string[]) =>
  filters.datasets ?? allDatasets;

const initialState: SnowSelections = {
  mapFilters: {
    dataset: null,
    variable: null,
    selectedTime: null,
  },

  activeOverlays: [], // string[] of overlay IDs currently shown on the map

  // Polygon layers from S3/pmtiles
  activePolygonLayer: null, // string (layer id) | null — exclusive selection

  // Every polygon under the last map click, including nested/overlapping ones
  polygonFeatures: [], // [{ id, name, ... }] — deduped feature properties
  polygonClickLngLat: null, // { lon, lat } | null — where the polygons were picked
  selectedLocation: null, // { primary_location_id, name } | null — feature chosen for a warehouse query

  clickedPoint: null, // { lon, lat, time } | null — last point clicked on the map, with the map's date
  polygonQuery: null, // { location_id, name, time } | null — polygon loaded for a timeseries, with the map's date

  // Datasets and time span for the point or polygon timeseries
  timeseriesFilters: DEFAULT_TIMESERIES_FILTERS,
};

type SnowState = SnowSelections & {
  updateMapFilters: (patch: Partial<MapFilters>) => void;
  updateTimeseriesFilters: (patch: Partial<GriddedTimeseriesFilters>) => void;
  /** Shows one overlay at a time: toggles the given one, replacing any other. */
  toggleOverlay: (id: string) => void;
  setActivePolygonLayer: (id: string | null) => void;
  setPolygonFeatures: (payload: PolygonFeaturesPayload) => void;
  clearPolygonFeatures: () => void;
  selectLocation: (location: SelectedLocation) => void;
  /** The timeseries panel plots whichever was requested last: this point or a polygon. */
  setClickedPoint: (query: PointQuery | null) => void;
  loadPolygonTimeseries: (query: PolygonQuery) => void;
};

/** The snow view's selections, for as long as the view is shown. */
export const { Provider: SnowStoreProvider, useStore: useSnowStore } = createScopedStore<SnowState>(
  'useSnowStore',
  (set) => ({
    ...initialState,

    updateMapFilters: (patch) =>
      set((state) => ({ mapFilters: { ...state.mapFilters, ...patch } })),

    updateTimeseriesFilters: (patch) =>
      set((state) => ({ timeseriesFilters: { ...state.timeseriesFilters, ...patch } })),

    toggleOverlay: (id) =>
      set((state) => ({
        activeOverlays: state.activeOverlays.includes(id)
          ? state.activeOverlays.filter((x) => x !== id)
          : [id],
      })),

    setActivePolygonLayer: (activePolygonLayer) =>
      set({
        activePolygonLayer,
        // Features from the previous layer no longer apply
        polygonFeatures: [],
        polygonClickLngLat: null,
        selectedLocation: null,
      }),

    setPolygonFeatures: (payload) =>
      set({
        polygonFeatures: Array.isArray(payload?.features) ? payload.features : [],
        polygonClickLngLat: payload?.lngLat ?? null,
        selectedLocation: null,
      }),

    clearPolygonFeatures: () =>
      set({ polygonFeatures: [], polygonClickLngLat: null, selectedLocation: null }),

    selectLocation: (selectedLocation) => set({ selectedLocation }),

    setClickedPoint: (clickedPoint) => set({ clickedPoint, polygonQuery: null }),

    loadPolygonTimeseries: (polygonQuery) => set({ polygonQuery, clickedPoint: null }),
  })
);
