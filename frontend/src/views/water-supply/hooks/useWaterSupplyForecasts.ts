import { useQueries, useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useMemo } from 'react';

import { locationIdAliasesQueryOptions } from '@/shared/queries/crosswalks';
import {
  earliestSecondaryValueTimeQueryOptions,
  primaryTimeseriesQueryOptions,
  secondaryTimeseriesQueryOptions,
} from '@/shared/queries/timeseries';

import {
  WATER_SUPPLY_SOURCES,
  getSource,
  getSourceWindows,
  type WaterSupplySource,
} from '../sources';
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
    queries: sources.map((source) =>
      earliestSecondaryValueTimeQueryOptions(locationId, source.forecastConfiguration)
    ),
    combine: combineResults,
  });

  const aliases = useQuery(locationIdAliasesQueryOptions([locationId]));

  const forecastRange = waterYearRange(waterYear);
  const forecasts = useQueries({
    queries: sources.map((source) =>
      secondaryTimeseriesQueryOptions(locationId, {
        configuration: source.forecastConfiguration,
        start_date: forecastRange.start,
        end_date: forecastRange.end,
      })
    ),
    combine: combineResults,
  });

  const observationRange = waterYearObservationRange(waterYear);
  const observations = useQueries({
    queries: sources.map((source) =>
      primaryTimeseriesQueryOptions(
        aliases.data && [
          locationId,
          ...aliases.data
            .map((alias) => alias.location_id_alias)
            .filter((alias) => getSource(alias) === source),
        ],
        {
          configuration: source.observedConfiguration,
          start_date: observationRange.start,
          end_date: observationRange.end,
        }
      )
    ),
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
              ? buildForecastWindows(
                  forecastData,
                  observations.data[index] ?? [],
                  waterYear,
                  getSourceWindows(source)
                )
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
