import { DEFAULT_THEME } from '@mantine/core';
import type Plotly from 'plotly.js-dist-min';

import { FvedTheme } from '@/theme';

import { SERIES_COLORS } from './plotColors';

// Plotly needs literal values, so these come from the theme rather than its CSS variables.
const FONT_FAMILY = FvedTheme.fontFamily ?? DEFAULT_THEME.fontFamily;
const { gray } = DEFAULT_THEME.colors;

type Layout = Partial<Plotly.Layout>;

const BASE_AXIS: Partial<Plotly.LayoutAxis> = {
  automargin: true,
  gridcolor: gray[2],
  linecolor: gray[4],
  showline: true,
  zerolinecolor: gray[4],
};

const BASE_LAYOUT: Layout = {
  font: { family: FONT_FAMILY, size: 12, color: gray[7] },
  colorway: SERIES_COLORS,
  paper_bgcolor: 'rgba(0, 0, 0, 0)',
  plot_bgcolor: 'rgba(0, 0, 0, 0)',
  hoverlabel: { font: { family: FONT_FAMILY, size: 12 } },
  autosize: true,
};

/**
 * Above the plot area, left-aligned: a legend beside the plot would take width
 * the narrow dock can't spare. Plotly grows the top margin to fit as it wraps.
 */
const BASE_LEGEND: Partial<Plotly.Legend> = {
  orientation: 'h',
  x: 0,
  xanchor: 'left',
  y: 1.02,
  yanchor: 'bottom',
  bgcolor: 'rgba(0, 0, 0, 0)',
};

// Small on purpose: axis automargin and the legend expand it to fit their labels.
const BASE_MARGIN: Partial<Plotly.Margin> = { t: 8, r: 16, b: 8, l: 8 };

/** The app's plot layout, with `overrides` merged in (one level deep for axes, legend and margin). */
export const plotLayout = (overrides: Layout = {}): Layout => ({
  ...BASE_LAYOUT,
  ...overrides,
  xaxis: { ...BASE_AXIS, ...overrides.xaxis },
  yaxis: { ...BASE_AXIS, ...overrides.yaxis },
  legend: { ...BASE_LEGEND, ...overrides.legend },
  margin: { ...BASE_MARGIN, ...overrides.margin },
});

/** Plotly config shared by every plot. */
export const plotConfig = (overrides: Partial<Plotly.Config> = {}): Partial<Plotly.Config> => ({
  responsive: true,
  displaylogo: false,
  ...overrides,
});
