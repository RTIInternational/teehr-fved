import { apiCallJson } from './client';
import type { OgcResponse } from './ogc';
import { normalizeEndpoint } from './utils';

export type LocationCrosswalk = {
  /** The `locations` ID. */
  primary_location_id: string;
  /** The ID secondary (forecast) timeseries are stored under. */
  secondary_location_id: string;
};

type LocationCrosswalkFilters = {
  primaryLocationIds?: string[];
  /** Source prefixes without the dash, e.g. 'cnrfc'. */
  secondaryLocationIdPrefixes?: string[];
};

/** All crosswalk rows matching the filters, following pagination links. */
export const getLocationCrosswalks = async ({
  primaryLocationIds = [],
  secondaryLocationIdPrefixes = [],
}: LocationCrosswalkFilters = {}) => {
  const params = new URLSearchParams();
  primaryLocationIds.forEach((id) => params.append('primary_location_id', id));
  secondaryLocationIdPrefixes.forEach((prefix) =>
    params.append('secondary_location_id_prefix', prefix)
  );

  let nextEndpoint: string | null = `/collections/location_crosswalks/items?${params.toString()}`;
  const items: LocationCrosswalk[] = [];

  while (nextEndpoint) {
    const response: OgcResponse<LocationCrosswalk> = await apiCallJson(nextEndpoint);
    items.push(...(response?.items ?? []));
    const nextHref = response?.links?.find((link) => link.rel === 'next')?.href;
    nextEndpoint = nextHref ? normalizeEndpoint(nextHref) : null;
  }

  return items;
};
