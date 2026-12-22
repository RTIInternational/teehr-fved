import type { MapFilters } from '@/shared/types/maps';
import type { TimeseriesFilters } from '@/shared/types/timeseries';

import { useStreamflowStore } from '../store';

// Custom hook for filter management

export const useFilters = () => {
  const mapFilters = useStreamflowStore((state) => state.mapFilters);
  const timeseriesFilters = useStreamflowStore((state) => state.timeseriesFilters);
  const updateMapFilters: (filters: Partial<MapFilters>) => void = useStreamflowStore(
    (state) => state.updateMapFilters
  );
  const updateTimeseriesFilters: (filters: Partial<TimeseriesFilters>) => void = useStreamflowStore(
    (state) => state.updateTimeseriesFilters
  );

  return {
    mapFilters,
    timeseriesFilters,
    updateMapFilters,
    updateTimeseriesFilters,
  };
};
