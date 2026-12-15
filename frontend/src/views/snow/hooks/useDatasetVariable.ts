import { useVariables } from '@/shared/queries/gridded/variables';

import { useDashboard } from '../DashboardContext';

/**
 * The selected variable once it belongs to the selected dataset, else null. On a
 * dataset change the old dataset's variable stays selected until one is picked,
 * and requests for it would fail (422) against the new dataset.
 */
export const useDatasetVariable = () => {
  const { dataset, variable } = useDashboard().state.mapFilters;
  const variables = useVariables(dataset);
  return variable && variables.data.includes(variable) ? variable : null;
};
