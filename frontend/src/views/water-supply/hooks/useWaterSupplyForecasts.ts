import { skipToken, useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import { getLocationIdAliases } from '@/shared/api/crosswalks';
import {
  getEarliestSecondaryValueTime,
  getPrimaryTimeseries,
  getSecondaryTimeseries,
} from '@/shared/api/timeseries';

import type { WaterSupplySource } from '../sources';
import {
  buildForecastWindows,
  waterYearObservationRange,
  waterYearOfTime,
  waterYearRange,
  type ForecastWindow,
} from '../utils/volumes';

/**
 * A site's forecasts and observations from one source for one water year,
 * grouped by window, and the first water year the site has forecasts for.
 *
 * Forecasts are fetched by the site's location ID (the API resolves the
 * crosswalk); observations by the site's ID and its aliases from the source,
 * since the API matches primary timeseries on the ID they were stored under.
 */
export const useWaterSupplyForecasts = (
  locationId: string,
  source: WaterSupplySource | undefined,
  waterYear: number
) => {
  // The first water year with forecasts bounds the years worth offering.
  const firstForecast = useQuery({
    queryKey: ['waterSupplyFirstForecast', locationId, source?.forecastConfiguration],
    queryFn: source
      ? () => getEarliestSecondaryValueTime(locationId, source.forecastConfiguration)
      : skipToken,
    select: (valueTime) => (valueTime ? waterYearOfTime(valueTime) : null),
  });

  const aliases = useQuery({
    queryKey: ['locationIdAliases', locationId, source?.prefix],
    queryFn: source
      ? () => getLocationIdAliases({ locationIds: [locationId], aliasPrefixes: [source.prefix] })
      : skipToken,
  });

  const forecasts = useQuery({
    queryKey: ['waterSupplyForecasts', locationId, source?.forecastConfiguration, waterYear],
    queryFn: source
      ? () => {
          const { start, end } = waterYearRange(waterYear);
          return getSecondaryTimeseries(locationId, {
            configuration: source.forecastConfiguration,
            start_date: start,
            end_date: end,
          });
        }
      : skipToken,
  });

  const observedLocationIds = aliases.data
    ? [locationId, ...aliases.data.map((alias) => alias.location_id_alias)]
    : null;

  const observations = useQuery({
    queryKey: [
      'waterSupplyObservations',
      observedLocationIds,
      source?.observedConfiguration,
      waterYear,
    ],
    queryFn:
      source && observedLocationIds
        ? () => {
            const { start, end } = waterYearObservationRange(waterYear);
            return getPrimaryTimeseries(observedLocationIds, {
              configuration: source.observedConfiguration,
              start_date: start,
              end_date: end,
            });
          }
        : skipToken,
  });

  const windows = useMemo<ForecastWindow[]>(
    () =>
      forecasts.data
        ? buildForecastWindows(forecasts.data, observations.data ?? [], waterYear)
        : [],
    [forecasts.data, observations.data, waterYear]
  );

  return {
    windows,
    /** Null until known, or if the request fails. */
    firstWaterYear: firstForecast.data ?? null,
    isLoading: aliases.isLoading || forecasts.isLoading || observations.isLoading,
    error: aliases.error ?? forecasts.error ?? observations.error,
  };
};
