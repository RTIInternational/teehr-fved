import { useEffect, useRef } from 'react';

import { SNOW_DASHBOARD_DEFAULTS, selectDefault } from '@/config/dashboardDefaults';
import { useDatasets } from '@/shared/queries/gridded/datasets';

import { ActionTypes, useDashboard } from '../DashboardContext';

/**
 * Snow view defaults: the preferred SWE dataset when nothing is selected. The map
 * shows the latest date until one is picked. State present at mount is treated as
 * the user's and left alone. (Colors follow the variable: see useGriddedStyle.)
 */
export const useSnowDefaults = () => {
  const { state, dispatch } = useDashboard();
  const { dataset } = state.mapFilters;

  const datasets = useDatasets();

  const defaultAppliedRef = useRef(dataset !== null);
  useEffect(() => {
    if (defaultAppliedRef.current || datasets.data.length === 0) return;
    defaultAppliedRef.current = true;

    const preferred = selectDefault(SNOW_DASHBOARD_DEFAULTS.preferredDataset, datasets.data);
    if (!preferred) return;
    dispatch({
      type: ActionTypes.UPDATE_MAP_FILTERS,
      payload: {
        dataset: preferred,
        // A teehr name: GriddedControls picks the dataset's variable with it (else its first).
        variable: SNOW_DASHBOARD_DEFAULTS.preferredVariable,
      },
    });
  }, [datasets.data, dispatch]);
};
