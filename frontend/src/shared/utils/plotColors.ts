// Okabe–Ito palette with yellow and black removed
export const SERIES_COLORS = [
  '#0072B2', // blue
  '#E69F00', // orange
  '#009E73', // green
  '#D55E00', // vermillion
  '#56B4E9', // sky blue
  '#CC79A7', // reddish purple
];

/** The series color at `index` (wrapping around), optionally translucent. */
export const seriesColor = (index: number, opacity = 1) => {
  const hex = SERIES_COLORS[index % SERIES_COLORS.length];
  if (opacity === 1) return hex;
  const [r, g, b] = [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16));
  return `rgba(${r}, ${g}, ${b}, ${opacity})`;
};
