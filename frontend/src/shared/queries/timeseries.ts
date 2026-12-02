import { queryOptions, skipToken, useQuery } from '@tanstack/react-query';

import {
  getEarliestSecondaryValueTime,
  getPrimaryTimeseries,
  getSecondaryTimeseries,
  type PrimaryTimeseriesRequestFilters,
  type SecondaryTimeseriesRequestFilters,
  type TimeseriesRequestFilters,
} from '@/shared/api/timeseries';
import { ISO_TO_DURATION_NAME, isTimestepVariable } from '@/shared/utils/durationUtils';

import type { Timeseries } from '../types/timeseries';

const fetchPrimaryTimeseries = async (filters: TimeseriesRequestFilters): Promise<Timeseries[]> => {
  const { primary_location_id, primary } = filters;
  const { variables, start_date, end_date, duration } = primary;

  if (!primary_location_id || !variables?.length) {
    throw new Error('Missing required parameters: primary_location_id and variables are required');
  }

  const hasTimestepVar = filters.primary.variables?.some(isTimestepVariable);
  const primaryDuration = hasTimestepVar ? duration : null;

  const primaryFilters = {
    variable: variables,
    start_date,
    end_date,
    ...(primaryDuration && { duration: primaryDuration }),
  };

  return await getPrimaryTimeseries(primary_location_id, primaryFilters).then((results) =>
    results.map((series) => ({
      ...series,
      duration_token: primaryDuration ? ISO_TO_DURATION_NAME[primaryDuration] : null,
    }))
  );
};

const fetchSecondaryTimeseries = async (filters: TimeseriesRequestFilters) => {
  const { primary_location_id, secondary } = filters;
  const {
    configurations,
    variables,
    start_date,
    end_date,
    reference_start_date,
    reference_end_date,
  } = secondary;

  if (!primary_location_id || !configurations?.length || !variables?.length) {
    throw new Error(
      'Missing required parameters: primary_location_id, configurations, and variables are required'
    );
  }

  // Load secondary data with multi-value configuration filtering
  const secondaryFilters = {
    variable: variables,
    start_date,
    end_date,
    reference_start_date,
    reference_end_date,
    configuration: configurations,
  };

  return await getSecondaryTimeseries(primary_location_id, secondaryFilters);
};

export const usePrimaryTimeseries = (filters?: TimeseriesRequestFilters) =>
  useQuery({
    queryKey: ['timeseries', 'primary', filters],
    queryFn: () => {
      if (!filters) {
        throw new Error('Filters are required to fetch timeseries');
      }
      return fetchPrimaryTimeseries(filters);
    },
    enabled: !!filters && !!filters.primary_location_id && !!filters.primary?.variables?.length,
  });

export const useSecondaryTimeseries = (filters?: TimeseriesRequestFilters) =>
  useQuery({
    queryKey: ['timeseries', 'secondary', filters],
    queryFn: () => {
      if (!filters) {
        throw new Error('Filters are required to fetch timeseries');
      }
      return fetchSecondaryTimeseries(filters);
    },
    enabled:
      !!filters &&
      !!filters.primary_location_id &&
      !!filters.secondary?.configurations?.length &&
      !!filters.secondary?.variables?.length,
  });

/**
 * Primary timeseries stored under any of `locationIds`, such as a location's
 * ID and its aliases; skipped until the IDs are known.
 */
export const primaryTimeseriesQueryOptions = (
  locationIds: string[] | undefined,
  filters: PrimaryTimeseriesRequestFilters
) =>
  queryOptions({
    queryKey: ['timeseries', 'primary', locationIds, filters],
    queryFn: locationIds ? () => getPrimaryTimeseries(locationIds, filters) : skipToken,
  });

/** Secondary timeseries crosswalked to a primary location. */
export const secondaryTimeseriesQueryOptions = (
  primaryLocationId: string,
  filters: SecondaryTimeseriesRequestFilters
) =>
  queryOptions({
    queryKey: ['timeseries', 'secondary', primaryLocationId, filters],
    queryFn: () => getSecondaryTimeseries(primaryLocationId, filters),
  });

/** The earliest secondary value time of a configuration at a primary location, or null. */
export const earliestSecondaryValueTimeQueryOptions = (
  primaryLocationId: string,
  configuration: string
) =>
  queryOptions({
    queryKey: ['timeseries', 'secondary', 'earliestValueTime', primaryLocationId, configuration],
    queryFn: () => getEarliestSecondaryValueTime(primaryLocationId, configuration),
  });
