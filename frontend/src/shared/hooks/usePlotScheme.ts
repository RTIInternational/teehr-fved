import { useComputedColorScheme } from '@mantine/core';

import type { PlotScheme } from '@/shared/utils/plotLayout';

/**
 * The color scheme plots are drawn in: the resolved light or dark scheme, even
 * when the user's choice is "system". Plotly can't read CSS variables, so plots
 * must redraw when this changes; include it in the drawing effect's dependencies.
 */
export const usePlotScheme = (): PlotScheme =>
  // Read synchronously, so the first draw already uses the right colors.
  useComputedColorScheme('light', { getInitialValueInEffect: false });
