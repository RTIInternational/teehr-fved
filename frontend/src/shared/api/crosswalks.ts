import { apiCallJson } from './client';
import type { OgcResponse } from './ogc';
import { normalizeEndpoint } from './utils';

export type LocationCrosswalk = {
  /** The `locations` ID. */
  primary_location_id: string;
  /** The ID secondary (forecast) timeseries are stored under. */
  secondary_location_id: string;
};

export type LocationIdAlias = {
  /** The `locations` ID. */
  location_id: string;
  /** Another ID primary (observed) timeseries may be stored under. */
  location_id_alias: string;
};

/** Every record of a mapping collection, following pagination links. */
const getAllRecords = async <T>(collection: string, params: URLSearchParams) => {
  let nextEndpoint: string | null = `/collections/${collection}/items?${params.toString()}`;
  const items: T[] = [];

  while (nextEndpoint) {
    const response: OgcResponse<T> = await apiCallJson(nextEndpoint);
    items.push(...(response?.items ?? []));
    const nextHref = response?.links?.find((link) => link.rel === 'next')?.href;
    nextEndpoint = nextHref ? normalizeEndpoint(nextHref) : null;
  }

  return items;
};

type LocationCrosswalkFilters = {
  primaryLocationIds?: string[];
  /** Source prefixes without the dash, e.g. 'cnrfc'. */
  secondaryLocationIdPrefixes?: string[];
};

/** All crosswalk rows matching the filters. */
export const getLocationCrosswalks = ({
  primaryLocationIds = [],
  secondaryLocationIdPrefixes = [],
}: LocationCrosswalkFilters = {}) => {
  const params = new URLSearchParams();
  primaryLocationIds.forEach((id) => params.append('primary_location_id', id));
  secondaryLocationIdPrefixes.forEach((prefix) =>
    params.append('secondary_location_id_prefix', prefix)
  );
  return getAllRecords<LocationCrosswalk>('location_crosswalks', params);
};

type LocationIdAliasFilters = {
  locationIds?: string[];
  /** Alias prefixes without the dash, e.g. 'cnrfc'. */
  aliasPrefixes?: string[];
};

/** All location ID alias rows matching the filters. */
export const getLocationIdAliases = ({
  locationIds = [],
  aliasPrefixes = [],
}: LocationIdAliasFilters = {}) => {
  const params = new URLSearchParams();
  locationIds.forEach((id) => params.append('location_id', id));
  aliasPrefixes.forEach((prefix) => params.append('location_id_alias_prefix', prefix));
  return getAllRecords<LocationIdAlias>('location_id_aliases', params);
};
