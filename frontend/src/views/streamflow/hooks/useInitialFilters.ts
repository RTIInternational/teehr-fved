import { useEffect } from 'react';

import { FORECAST_DASHBOARD_DEFAULTS, selectDefault } from '@/config/dashboardDefaults';
import { useDistinctValues } from '@/shared/queries/distinctValues';

import { useStreamflowStore } from '../store';

/**
 * Load filters from data warehouse API and apply defaults
 * @param table Data warehouse table to reference in queries
 * @returns UseQueryResult objects for configurations and variables
 */
export const useInitialFilters = (table: string) => {
  const initializeFilters = useStreamflowStore((state) => state.initializeFilters);

  const configurations = useDistinctValues(table, 'configuration_name');
  const variables = useDistinctValues(table, 'variable_name');
  useDistinctValues('primary_timeseries', 'variable_name');

  const defaultConfiguration = selectDefault(
    FORECAST_DASHBOARD_DEFAULTS.preferredConfiguration,
    configurations.data ?? []
  );

  const defaultVariable = selectDefault(
    FORECAST_DASHBOARD_DEFAULTS.preferredVariable,
    variables.data ?? []
  );

  useEffect(() => {
    if (!defaultConfiguration || !defaultVariable) {
      return;
    }

    initializeFilters({ configuration: defaultConfiguration, variable: defaultVariable });
  }, [defaultConfiguration, defaultVariable, initializeFilters]);

  return {
    configurations,
    variables,
  };
};
