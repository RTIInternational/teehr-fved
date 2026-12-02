import { skipToken, useQueries, useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useMemo } from 'react';

import { getLocationIdAliases } from '@/shared/api/crosswalks';
import {
  getEarliestSecondaryValueTime,
  getPrimaryTimeseries,
  getSecondaryTimeseries,
} from '@/shared/api/timeseries';

import { WATER_SUPPLY_SOURCES, getSource, type WaterSupplySource } from '../sources';
import {
  buildForecastWindows,
  waterYearObservationRange,
  waterYearOfTime,
  waterYearRange,
  type ForecastWindow,
} from '../utils/volumes';

/** Query results reduced to what the hook needs; structurally shared, so stable while unchanged. */
const combineResults = <T>(results: UseQueryResult<T>[]) => ({
  data: results.map((result) => result.data),
  isLoading: results.some((result) => result.isLoading),
  error: results.find((result) => result.error)?.error ?? null,
});

export type SourceForecasts = {
  source: WaterSupplySource;
  windows: ForecastWindow[];
};

/**
 * A site's forecasts and observations from each of `sources` for one water
 * year, grouped by window, and the first water year any of them has
 * forecasts for.
 *
 * Forecasts are fetched by the site's location ID (the API resolves the
 * crosswalk); observations by the site's ID and its aliases from each source,
 * since the API matches primary timeseries on the ID they were stored under.
 * Each source is its own query, so adding or removing one refetches nothing
 * else.
 */
export const useWaterSupplyForecasts = (
  locationId: string,
  sources: WaterSupplySource[],
  waterYear: number
) => {
  // The first water year with forecasts bounds the years worth offering.
  const firstForecasts = useQueries({
    queries: sources.map((source) => ({
      queryKey: ['waterSupplyFirstForecast', locationId, source.forecastConfiguration],
      queryFn: () => getEarliestSecondaryValueTime(locationId, source.forecastConfiguration),
    })),
    combine: combineResults,
  });

  const aliases = useQuery({
    queryKey: ['locationIdAliases', locationId],
    queryFn: () => getLocationIdAliases({ locationIds: [locationId] }),
  });

  const forecasts = useQueries({
    queries: sources.map((source) => ({
      queryKey: ['waterSupplyForecasts', locationId, source.forecastConfiguration, waterYear],
      queryFn: () => {
        const { start, end } = waterYearRange(waterYear);
        return getSecondaryTimeseries(locationId, {
          configuration: source.forecastConfiguration,
          start_date: start,
          end_date: end,
        });
      },
    })),
    combine: combineResults,
  });

  const observations = useQueries({
    queries: sources.map((source) => {
      const observedLocationIds = aliases.data && [
        locationId,
        ...aliases.data
          .map((alias) => alias.location_id_alias)
          .filter((alias) => getSource(alias) === source),
      ];
      return {
        queryKey: [
          'waterSupplyObservations',
          observedLocationIds,
          source.observedConfiguration,
          waterYear,
        ],
        queryFn: observedLocationIds
          ? () => {
              const { start, end } = waterYearObservationRange(waterYear);
              return getPrimaryTimeseries(observedLocationIds, {
                configuration: source.observedConfiguration,
                start_date: start,
                end_date: end,
              });
            }
          : skipToken,
      };
    }),
    combine: combineResults,
  });

  // Keyed by the sources' prefixes, so callers can pass a new array each render.
  const sourceKey = sources.map(({ prefix }) => prefix).join(',');
  const bySource = useMemo<SourceForecasts[]>(
    () =>
      sourceKey.split(',').flatMap((prefix, index) => {
        const source = WATER_SUPPLY_SOURCES.find((entry) => entry.prefix === prefix);
        if (!source) return [];
        const forecastData = forecasts.data[index];
        return [
          {
            source,
            windows: forecastData
              ? buildForecastWindows(forecastData, observations.data[index] ?? [], waterYear)
              : [],
          },
        ];
      }),
    [sourceKey, waterYear, forecasts.data, observations.data]
  );

  const firstYears = firstForecasts.data.flatMap((valueTime) =>
    valueTime ? [waterYearOfTime(valueTime)] : []
  );

  return {
    bySource,
    /** Null until known, or if every request fails. */
    firstWaterYear: firstYears.length > 0 ? Math.min(...firstYears) : null,
    isLoading: aliases.isLoading || forecasts.isLoading || observations.isLoading,
    error: aliases.error ?? forecasts.error ?? observations.error,
  };
};
