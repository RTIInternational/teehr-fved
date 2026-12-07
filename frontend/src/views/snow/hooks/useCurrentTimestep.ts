import { useMemo } from 'react';

import { useTimesteps } from '@/shared/queries/gridded/timesteps';

import { useDashboard } from '../DashboardContext';
import { resolveTimestepIndex } from '../utils/timesteps';

/**
 * The active dataset's timestep the map shows for the user's chosen time, as an
 * index into its timesteps (-1 while there are none) and as the time itself.
 */
export const useMapTimestep = () => {
  const { state } = useDashboard();
  const { dataset, selectedTime } = state.mapFilters;
  const timesteps = useTimesteps(dataset);
  const index = useMemo(
    () => resolveTimestepIndex(timesteps.data, selectedTime),
    [timesteps.data, selectedTime]
  );
  return { timesteps, index, timestep: timesteps.data[index] ?? null };
};

// The date the map shows
export const useCurrentTimestep = () => useMapTimestep().timestep;
