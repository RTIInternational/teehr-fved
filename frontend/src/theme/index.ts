import { createTheme } from '@mantine/core';

// U.S. Bureau of Reclamation: light blue #007396, dark blue #003E51, gold #c69214.
// Shades step evenly in OKLCH lightness at each official color's hue.
const brand = [
  '#e9f8ff',
  '#cbeeff',
  '#9adfff',
  '#72cbf1',
  '#5bb4da',
  '#439ec3',
  '#2d8cb0',
  '#177ca0',
  '#007396', // primary (filled components)
  '#003E51', // dark
] as const;

const accent = [
  '#fff4e1',
  '#fee8c2',
  '#fdd997',
  '#fac458',
  '#eab446',
  '#dca737',
  '#cf9b25',
  '#c69214', // accent
  '#9d7201',
  '#805c02',
] as const;

/** Literal brand colors, for places that can't read CSS variables (e.g. MapLibre paint). */
export const BRAND_COLORS = {
  primary: brand[8],
  primaryDark: brand[9],
  accent: accent[7],
} as const;

export const FvedTheme = createTheme({
  colors: { brand: [...brand], accent: [...accent] },
  primaryColor: 'brand',
  primaryShade: 8,
});
