import { createTheme } from '@mantine/core';

/**
 * Official USBR brand colors. Use these where a literal color is required,
 * such as MapLibre paint properties; elsewhere prefer Mantine's CSS variables.
 */
export const USBR_COLORS = {
  lightBlue: '#007396',
  darkBlue: '#003E51',
  yellow: '#ddcba4',
  gold: '#c69214',
} as const;

export const FvedTheme = createTheme({
  // Shades 0 (lightest) to 9 (darkest), stepped evenly in OKLCH lightness at each
  // brand color's hue, so they read as one color. Brand colors stay at the shades
  // already used: blue 8 (primary) and 9, gold 7.
  colors: {
    usbrBlue: [
      '#e9f8ff',
      '#cbeeff',
      '#9adfff',
      '#72cbf1',
      '#5bb4da',
      '#439ec3',
      '#2d8cb0',
      '#177ca0',
      USBR_COLORS.lightBlue,
      USBR_COLORS.darkBlue,
    ],
    usbrGold: [
      '#fff4e1',
      '#fee8c2',
      '#fdd997',
      '#fac458',
      '#eab446',
      '#dca737',
      '#cf9b25',
      USBR_COLORS.gold,
      '#9d7201',
      '#805c02',
    ],
  },
  primaryColor: 'usbrBlue',
  primaryShade: 8,
});
