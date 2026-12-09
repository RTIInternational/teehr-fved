import { seriesColor, type PlotScheme } from '@/shared/utils/plotColors';

/**
 * Water supply forecast sources, each with a unique `key`. `prefix` is the ID
 * prefix of the locations a source's data is stored under: forecasts under IDs
 * crosswalked to the site's `locations` ID, observations under its location ID
 * aliases. Sources from one agency can share a prefix.
 *
 * Add a source here once its forecasts are ingested. `windows` lists the
 * windows (e.g. '0407') to show, for a source that also stores others;
 * without it, every window with forecasts is shown. `locationIdLabel` names
 * the location IDs of sources sharing a prefix; without it, `label` does.
 */
export const WATER_SUPPLY_SOURCES = [
  {
    key: 'cnrfc',
    prefix: 'cnrfc',
    label: 'CNRFC',
    forecastConfiguration: 'cnrfc_forecast',
    observedConfiguration: 'cnrfc_observed',
  },
  {
    key: 'cdec',
    prefix: 'cdec',
    label: 'CA Bulletin 120',
    forecastConfiguration: 'cdec_forecast',
    observedConfiguration: 'cdec_observed',
  },
  {
    key: 'nrcs',
    prefix: 'nrcs',
    label: 'NRCS',
    forecastConfiguration: 'nrcs_adjusted_forecast',
    observedConfiguration: 'nrcs_adjusted_observed',
    // Full seasonal windows only; NRCS also stores in-season remainder
    // forecasts (e.g. May-Jul) for traceability.
    windows: ['0207', '0209', '0307', '0309', '0406', '0407', '0409'],
  },
  // CBRFC's official and ESP forecasts are stored under the same location IDs.
  {
    key: 'cbrfc-official',
    prefix: 'cbrfc',
    label: 'CBRFC Official',
    locationIdLabel: 'CBRFC',
    forecastConfiguration: 'cbrfc_unregulated_official_forecast',
    observedConfiguration: 'cbrfc_unregulated_observed',
  },
  {
    key: 'cbrfc-esp',
    prefix: 'cbrfc',
    label: 'CBRFC ESP',
    locationIdLabel: 'CBRFC',
    forecastConfiguration: 'cbrfc_unregulated_esp_forecast',
    observedConfiguration: 'cbrfc_unregulated_observed',
  },
] as const;

export type WaterSupplySource = (typeof WATER_SUPPLY_SOURCES)[number];

export const WATER_SUPPLY_SOURCE_PREFIXES = [
  ...new Set(WATER_SUPPLY_SOURCES.map(({ prefix }) => prefix)),
];

/** The windows a source shows; undefined for all of them. */
export const getSourceWindows = (source: WaterSupplySource): readonly string[] | undefined =>
  'windows' in source ? source.windows : undefined;

/** What a source's location IDs are called, e.g. 'CBRFC' for both CBRFC sources. */
export const getLocationIdLabel = (source: WaterSupplySource) =>
  'locationIdLabel' in source ? source.locationIdLabel : source.label;

const locationIdPrefix = (locationId: string) => locationId.split('-', 1)[0];

/** Whether `source`'s data is stored under a location ID, e.g. 'cnrfc-FOLC1' for CNRFC. */
export const isSourceLocationId = (source: WaterSupplySource, locationId: string) =>
  locationIdPrefix(locationId) === source.prefix;

/** The sources whose data is stored under a location ID; sources can share one. */
export const getLocationIdSources = (locationId: string): WaterSupplySource[] =>
  WATER_SUPPLY_SOURCES.filter((source) => isSourceLocationId(source, locationId));

/** A source's plot color in `scheme`, the same wherever it is drawn. */
export const getSourceColor = (source: WaterSupplySource, scheme: PlotScheme, opacity = 1) =>
  seriesColor(scheme, WATER_SUPPLY_SOURCES.indexOf(source), opacity);
