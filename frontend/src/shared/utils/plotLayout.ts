import { DEFAULT_THEME } from '@mantine/core';
import type Plotly from 'plotly.js-dist-min';

import { FvedTheme } from '@/theme';

import { SERIES_COLORS, type PlotScheme } from './plotColors';

export type { PlotScheme };

// Plotly needs literal values, so these come from the theme rather than its CSS variables.
const FONT_FAMILY = FvedTheme.fontFamily ?? DEFAULT_THEME.fontFamily;
const { gray, dark } = DEFAULT_THEME.colors;

type PlotTheme = {
  /** Axis titles, tick labels, legend and hover text. */
  text: string;
  grid: string;
  /** Axis and zero lines. */
  axis: string;
  /** Behind hover boxes that aren't a trace's color, e.g. unified hover. */
  surface: string;
  /** Modebar icons, idle and active. */
  modebar: string;
  modebarActive: string;
  /** Observations, which stand apart from the forecast series colors: the first is the main one. */
  observed: readonly string[];
  /** Reference lines and secondary marks, such as min/max. */
  muted: string;
};

/** Plot colors for each color scheme, matched to Mantine's light and dark palettes. */
export const PLOT_THEMES: Record<PlotScheme, PlotTheme> = {
  light: {
    text: gray[7],
    grid: gray[2],
    axis: gray[4],
    surface: DEFAULT_THEME.white,
    modebar: gray[5],
    modebarActive: gray[8],
    observed: ['#000000', '#444444', '#1a1a6e', '#6e1a1a'],
    muted: gray[6],
  },
  dark: {
    text: dark[0],
    grid: dark[5],
    axis: dark[3],
    surface: dark[6],
    modebar: dark[2],
    modebarActive: dark[0],
    observed: [gray[0], gray[5], '#a6a6f2', '#f2a6a6'],
    muted: gray[6],
  },
};

type Layout = Partial<Plotly.Layout>;

const baseLayout = (scheme: PlotScheme, theme: PlotTheme): Layout => ({
  font: { family: FONT_FAMILY, size: 12, color: theme.text },
  colorway: [...SERIES_COLORS[scheme]],
  paper_bgcolor: 'rgba(0, 0, 0, 0)',
  plot_bgcolor: 'rgba(0, 0, 0, 0)',
  autosize: true,
  modebar: {
    bgcolor: 'rgba(0, 0, 0, 0)',
    color: theme.modebar,
    activecolor: theme.modebarActive,
  },
});

const baseAxis = (theme: PlotTheme): Partial<Plotly.LayoutAxis> => ({
  automargin: true,
  gridcolor: theme.grid,
  linecolor: theme.axis,
  showline: true,
  zerolinecolor: theme.axis,
});

/**
 * Per-point hover labels take their trace's color. A unified hover box falls
 * back to the (transparent) paper, so it gets the theme's surface instead.
 */
const baseHoverLabel = (
  theme: PlotTheme,
  hovermode: Layout['hovermode']
): Partial<Plotly.HoverLabel> => ({
  font: { family: FONT_FAMILY, size: 12 },
  ...(typeof hovermode === 'string' &&
    hovermode.endsWith('unified') && { bgcolor: theme.surface, bordercolor: theme.axis }),
});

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

/**
 * The app's plot layout in `scheme`, with `overrides` merged in (one level
 * deep for axes, legend, margin and hover labels).
 */
export const plotLayout = (scheme: PlotScheme, overrides: Layout = {}): Layout => {
  const theme = PLOT_THEMES[scheme];
  return {
    ...baseLayout(scheme, theme),
    ...overrides,
    xaxis: { ...baseAxis(theme), ...overrides.xaxis },
    yaxis: { ...baseAxis(theme), ...overrides.yaxis },
    legend: { ...BASE_LEGEND, ...overrides.legend },
    margin: { ...BASE_MARGIN, ...overrides.margin },
    hoverlabel: { ...baseHoverLabel(theme, overrides.hovermode), ...overrides.hoverlabel },
  };
};

/** Plotly config shared by every plot. */
export const plotConfig = (overrides: Partial<Plotly.Config> = {}): Partial<Plotly.Config> => ({
  responsive: true,
  displaylogo: false,
  ...overrides,
});
