import { useStreamflowStore } from '../store';

// Custom hook for location selection
export const useLocationSelection = () => {
  const selectedLocation = useStreamflowStore((state) => state.selectedLocation);
  const selectLocation = useStreamflowStore((state) => state.selectLocation);

  return {
    selectedLocation,
    selectLocation,
  };
};
