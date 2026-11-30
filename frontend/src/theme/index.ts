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
  colors: {
    usbrBlue: [
      '#d7f3fb',
      '#a9e6f9',
      '#7bd9f8',
      '#5ccef6',
      '#4ec7f6',
      '#46c4f7',
      '#39addc',
      '#2a9ac5',
      USBR_COLORS.lightBlue,
      USBR_COLORS.darkBlue,
    ],
    usbrGold: [
      '#fdf6e8',
      '#f3ebda',
      USBR_COLORS.yellow,
      '#f6dea5',
      '#f1cc74',
      '#ecbd4b',
      '#e8ae22',
      USBR_COLORS.gold,
      '#b7870b',
      '#9f7400',
    ],
  },
  primaryColor: 'usbrBlue',
  primaryShade: 8,
});
