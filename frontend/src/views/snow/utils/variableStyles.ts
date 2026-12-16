// Tile style for each variable of the gridded map, keyed by teehr variable name.
// Variables not listed here fall back to DEFAULT_VARIABLE_STYLE.
// min/max are in teehr units; useGriddedStyle converts them to the variable's stored units
// (its teehr:* attributes) for the tiles.
// The snow variables use xpublish-api's classed styles: NOHRSC's classes, in NOHRSC's colors or
// a high-contrast palette. Their min/max must be the classes' first and last break, since the
// server places the breaks between them. Values below min render transparent (the tiles'
// belowmincolor=transparent), as NOHRSC shows no snow.

type VariableStyle = {
  style: string;
  highContrastStyle: string;
  min: number;
  max: number;
};

export const DEFAULT_VARIABLE_STYLE: VariableStyle = {
  style: 'raster/turbo',
  highContrastStyle: 'raster/viridis',
  min: 0,
  max: 100,
};

const VARIABLE_STYLES: Record<string, VariableStyle> = {
  swe_daily_inst: {
    style: 'classed/nohrsc_swe',
    highContrastStyle: 'classed/contrast_swe',
    min: 1,
    max: 2000,
  },
  depth_daily_inst: {
    style: 'classed/nohrsc_depth',
    highContrastStyle: 'classed/contrast_depth',
    min: 10,
    max: 20000,
  },
};

export const getVariableStyle = (variable: string) =>
  VARIABLE_STYLES[variable] ?? DEFAULT_VARIABLE_STYLE;
