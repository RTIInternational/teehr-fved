export type PlotScheme = 'light' | 'dark';

/**
 * Okabe–Ito palette with yellow and black removed. In dark mode the blue is
 * lightened: the original is under 3:1 against Mantine's dark body.
 */
export const SERIES_COLORS: Record<PlotScheme, readonly string[]> = {
  light: [
    '#0072B2', // blue
    '#E69F00', // orange
    '#009E73', // green
    '#D55E00', // vermillion
    '#56B4E9', // sky blue
    '#CC79A7', // reddish purple
  ],
  dark: [
    '#4C9FD6', // blue, lightened
    '#E69F00', // orange
    '#009E73', // green
    '#D55E00', // vermillion
    '#56B4E9', // sky blue
    '#CC79A7', // reddish purple
  ],
};

/** The series color at `index` (wrapping around) in `scheme`, optionally translucent. */
export const seriesColor = (scheme: PlotScheme, index: number, opacity = 1) => {
  const colors = SERIES_COLORS[scheme];
  const hex = colors[index % colors.length];
  if (opacity === 1) return hex;
  const [r, g, b] = [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16));
  return `rgba(${r}, ${g}, ${b}, ${opacity})`;
};
