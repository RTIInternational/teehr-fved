import { createScopedStore } from '@/shared/stores/createScopedStore';
import type { MapLocation } from '@/shared/types/locations';

import type { MetricKey } from './utils/metrics';

export type MetricsViewMode = 'chart' | 'table';

type WaterSupplyState = {
  selectedLocation: MapLocation | null;
  /*
   * The user's picks, shared by the forecasts and metrics panels and kept
   * across locations; each panel falls back where a location lacks a pick.
   */
  /** Sources by key; null until the user picks: every source. */
  sourceKeys: string[] | null;
  /** Null until the user picks: the first window. */
  window: string | null;
  metricKey: MetricKey;
  metricsViewMode: MetricsViewMode;
  selectLocation: (location: MapLocation | null) => void;
  setSourceKeys: (keys: string[]) => void;
  setWindow: (window: string) => void;
  setMetricKey: (metricKey: MetricKey) => void;
  setMetricsViewMode: (mode: MetricsViewMode) => void;
};

/** The water supply view's selections, for as long as the view is shown. */
export const { Provider: WaterSupplyStoreProvider, useStore: useWaterSupplyStore } =
  createScopedStore<WaterSupplyState>('useWaterSupplyStore', (set) => ({
    selectedLocation: null,
    sourceKeys: null,
    window: null,
    metricKey: 'kge',
    metricsViewMode: 'chart',
    selectLocation: (selectedLocation) => set({ selectedLocation }),
    setSourceKeys: (sourceKeys) => set({ sourceKeys }),
    setWindow: (window) => set({ window }),
    setMetricKey: (metricKey) => set({ metricKey }),
    setMetricsViewMode: (metricsViewMode) => set({ metricsViewMode }),
  }));
