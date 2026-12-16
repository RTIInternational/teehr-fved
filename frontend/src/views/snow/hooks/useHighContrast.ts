import { useLocalStorage } from '@mantine/hooks';

const HIGH_CONTRAST_KEY = 'teehr:snow:high-contrast';

/**
 * Whether the gridded layer uses its high-contrast colors. Saved in localStorage, so it holds
 * across visits; every component reading it updates together.
 */
export const useHighContrast = () =>
  useLocalStorage({
    key: HIGH_CONTRAST_KEY,
    defaultValue: false,
    // Read it on the first render, so tiles are never requested in the other colors first
    getInitialValueInEffect: false,
  });
