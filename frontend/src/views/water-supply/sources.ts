import { seriesColor, type PlotScheme } from '@/shared/utils/plotColors';

/**
 * Water supply forecast sources, by the ID prefix of the locations their data
 * is stored under: forecasts under IDs crosswalked to the site's `locations`
 * ID, observations under its location ID aliases.
 *
 * Add a source here once its forecasts are ingested. `windows` lists the
 * windows (e.g. '0407') to show, for a source that also stores others;
 * without it, every window with forecasts is shown.
 */
export const WATER_SUPPLY_SOURCES = [
  {
    prefix: 'cnrfc',
    label: 'CNRFC',
    forecastConfiguration: 'cnrfc_forecast',
    observedConfiguration: 'cnrfc_observed',
  },
  {
    prefix: 'cdec',
    label: 'CA Bulletin 120',
    forecastConfiguration: 'cdec_forecast',
    observedConfiguration: 'cdec_observed',
  },
  {
    prefix: 'nrcs',
    label: 'NRCS',
    forecastConfiguration: 'nrcs_adjusted_forecast',
    observedConfiguration: 'nrcs_adjusted_observed',
    // Full seasonal windows only; NRCS also stores in-season remainder
    // forecasts (e.g. May-Jul) for traceability.
    windows: ['0207', '0209', '0307', '0309', '0406', '0407', '0409'],
  },
] as const;

export type WaterSupplySource = (typeof WATER_SUPPLY_SOURCES)[number];

export const WATER_SUPPLY_SOURCE_PREFIXES = WATER_SUPPLY_SOURCES.map(({ prefix }) => prefix);

/** The windows a source shows; undefined for all of them. */
export const getSourceWindows = (source: WaterSupplySource): readonly string[] | undefined =>
  'windows' in source ? source.windows : undefined;

const sourcePrefix = (locationId: string) => locationId.split('-', 1)[0];

/** The source a location ID belongs to, e.g. 'cnrfc-FOLC1' -> CNRFC. */
export const getSource = (locationId: string): WaterSupplySource | undefined =>
  WATER_SUPPLY_SOURCES.find((source) => source.prefix === sourcePrefix(locationId));

/** A source's plot color in `scheme`, the same wherever it is drawn. */
export const getSourceColor = (source: WaterSupplySource, scheme: PlotScheme, opacity = 1) =>
  seriesColor(scheme, WATER_SUPPLY_SOURCES.indexOf(source), opacity);
