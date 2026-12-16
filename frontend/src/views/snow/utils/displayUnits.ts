// The units the snow view shows values in. Values arrive in teehr's units (stored values go
// through teehrMapping first); a unit listed here is converted for display, others are shown as
// they are. The class ranges sent to the tiles stay in teehr's units (see useGriddedStyle).

import type { TeehrMapping } from '@/shared/api/gridded/variableAttrs';
import { formatUnitName } from '@/shared/utils/formatters';

// teehr unit (as formatUnitName shows it) -> the unit shown, and the factor to it
const DISPLAY_UNITS: Record<string, { units: string; factor: number }> = {
  mm: { units: 'in', factor: 1 / 25.4 },
};

type DisplayUnits = { units: string | null; convert: (value: number) => number };

/** The unit a value in teehr's `units` is shown in, and its conversion. */
export const displayUnits = (units: string | null): DisplayUnits => {
  const shown = units ? DISPLAY_UNITS[formatUnitName(units)] : undefined;
  return shown
    ? { units: shown.units, convert: (value) => value * shown.factor }
    : { units, convert: (value) => value };
};

/** `mapping` with its values and units in the units the snow view shows. */
export const displayMapping = (mapping: TeehrMapping): TeehrMapping => {
  const { units, convert } = displayUnits(mapping.units);
  const back = convert(1);
  return {
    ...mapping,
    units,
    toDisplay: (value) => convert(mapping.toDisplay(value)),
    fromDisplay: (value) => mapping.fromDisplay(value / back),
  };
};
