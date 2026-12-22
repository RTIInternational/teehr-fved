import { teehrMapping } from '@/shared/api/gridded/variableAttrs';
import { useVariableAttrs } from '@/shared/queries/gridded/variableAttrs';

import { useSnowStore } from '../store';
import { getVariableStyle } from '../utils/variableStyles';
import { useDatasetVariable } from './useDatasetVariable';
import { useHighContrast } from './useHighContrast';

export type GriddedStyle = {
  style: string;
  /** The range in the variable's stored units, as the tiles take it */
  min: number;
  max: number;
  highContrast: boolean;
};

/**
 * The gridded layer's tile style and range, from the selected variable's teehr name and the
 * high-contrast setting. Null until the variable's attributes load, since they hold its teehr
 * name and stored units.
 */
export const useGriddedStyle = (): GriddedStyle | null => {
  const dataset = useSnowStore((state) => state.mapFilters.dataset);
  const variable = useDatasetVariable();
  const variableAttrs = useVariableAttrs(dataset);
  const [highContrast] = useHighContrast();

  const attrs = variable ? variableAttrs.data?.[variable] : undefined;
  if (!variable || !attrs) return null;

  const mapping = teehrMapping(variable, attrs);
  const { style, highContrastStyle, min, max } = getVariableStyle(mapping.variable);
  return {
    style: highContrast ? highContrastStyle : style,
    min: mapping.fromDisplay(min),
    max: mapping.fromDisplay(max),
    highContrast,
  };
};
