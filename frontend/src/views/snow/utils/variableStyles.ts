// Per-variable default styling for the gridded map.
// Variables not listed here fall back to DEFAULT_VARIABLE_STYLE.
// Keyed by teehr variable name, with min/max in teehr units; they're converted to the
// variable's stored units (its teehr:* attributes) when applied to the tiles.
// Units listed here are used only if the API does not provide them from the
// dataset's variable attributes.
// The snow variables use xpublish-api's classed styles (NOHRSC's classes and colors), whose
// min/max must be the classes' first and last break: the server places the breaks between them.
// Values below min render transparent (the tiles' belowmincolor=transparent), as NOHRSC shows
// no snow.

type VariableStyle = {
  colorRamp: string;
  min: number;
  max: number;
  units: string | null;
};

export const DEFAULT_VARIABLE_STYLE: VariableStyle = {
  colorRamp: 'raster/turbo',
  min: 0,
  max: 100,
  units: null,
};

export const VARIABLE_STYLES: Record<string, VariableStyle> = {
  swe_daily_inst: {
    colorRamp: 'classed/nohrsc_swe',
    min: 1,
    max: 2000,
    units: 'mm',
  },
  depth_daily_inst: {
    colorRamp: 'classed/nohrsc_depth',
    min: 10,
    max: 20000,
    units: 'mm',
  },
};

export function getVariableStyle(variable: string) {
  return VARIABLE_STYLES[variable] ?? DEFAULT_VARIABLE_STYLE;
}
