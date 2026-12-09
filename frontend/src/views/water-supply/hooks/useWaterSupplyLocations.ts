import { useQuery } from '@tanstack/react-query';
import type { Feature, FeatureCollection, Point } from 'geojson';

import { getLocationCrosswalks } from '@/shared/api/crosswalks';
import { getLocationsGeojson } from '@/shared/api/locations';

import { WATER_SUPPLY_SOURCES, WATER_SUPPLY_SOURCE_PREFIXES, isSourceLocationId } from '../sources';

export type WaterSupplyLocations = {
  /** One point per site, with `primary_location_id`, `name` and `secondary_location_id` properties. */
  locations: FeatureCollection<Point>;
  /** Source (forecast) location IDs crosswalked to each site, by `locations` ID. */
  sourceIdsByLocation: Record<string, string[]>;
};

/**
 * Sites crosswalked to a water supply forecast source.
 *
 * A crosswalk means forecasts are fetched for the site, not that any have been
 * stored yet. Once the configurations_by_location summary resolves aliases and
 * carries geometry, it can replace these two requests.
 */
const fetchWaterSupplyLocations = async (): Promise<WaterSupplyLocations> => {
  const crosswalks = await getLocationCrosswalks({
    secondaryLocationIdPrefixes: WATER_SUPPLY_SOURCE_PREFIXES,
  });

  const sourceIdsByLocation: Record<string, string[]> = {};
  for (const { primary_location_id, secondary_location_id } of crosswalks) {
    (sourceIdsByLocation[primary_location_id] ??= []).push(secondary_location_id);
  }
  // In source order, as the panels list sources, then by ID
  const sourceRank = (id: string) =>
    WATER_SUPPLY_SOURCES.findIndex((source) => isSourceLocationId(source, id));
  Object.values(sourceIdsByLocation).forEach((ids) =>
    ids.sort((a, b) => sourceRank(a) - sourceRank(b) || a.localeCompare(b))
  );

  const locationIds = Object.keys(sourceIdsByLocation);
  if (locationIds.length === 0) {
    return { locations: { type: 'FeatureCollection', features: [] }, sourceIdsByLocation };
  }

  const collection = await getLocationsGeojson(locationIds);
  const features: Feature<Point>[] = (collection?.features ?? []).flatMap((feature) => {
    const id = String(feature.properties?.id ?? feature.id ?? '');
    const sourceIds = sourceIdsByLocation[id];
    if (!sourceIds) return [];
    return [
      {
        type: 'Feature',
        id,
        geometry: feature.geometry,
        properties: {
          primary_location_id: id,
          name: feature.properties?.name ?? id,
          // MapLibre flattens array properties to JSON strings; a joined string
          // also lets location search match source IDs.
          secondary_location_id: sourceIds.join(', '),
        },
      },
    ];
  });

  return { locations: { type: 'FeatureCollection', features }, sourceIdsByLocation };
};

export const useWaterSupplyLocations = () =>
  useQuery({
    queryKey: ['waterSupplyLocations', WATER_SUPPLY_SOURCE_PREFIXES],
    queryFn: fetchWaterSupplyLocations,
  });
