/**
 * Water supply forecast sources, by the ID prefix of the locations their
 * forecasts are stored under (crosswalked to the site's `locations` ID).
 *
 * Add a source here once its forecasts are ingested.
 */
export const WATER_SUPPLY_SOURCES = [
  { prefix: 'cnrfc', label: 'CNRFC' },
  { prefix: 'cdec', label: 'CDEC' },
] as const;

export const WATER_SUPPLY_SOURCE_PREFIXES = WATER_SUPPLY_SOURCES.map(({ prefix }) => prefix);

/** Display label for a source location ID, e.g. 'cnrfc-FOLC1' -> 'CNRFC'. */
export const getSourceLabel = (sourceLocationId: string) => {
  const prefix = sourceLocationId.split('-', 1)[0];
  return (
    WATER_SUPPLY_SOURCES.find((source) => source.prefix === prefix)?.label ?? prefix.toUpperCase()
  );
};
