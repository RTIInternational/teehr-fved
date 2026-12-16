// Fixed-size vertical color bar for the gridded layer, drawn from the tiles legend JSON so
// its size and position never depend on the value range or label widths.

import { Text } from '@mantine/core';

import type { LegendClass, TilesLegendResponse } from '@/shared/api/gridded/tiles';
import type { TeehrMapping } from '@/shared/api/gridded/variableAttrs';

import styles from './GriddedColorBar.module.css';

type GriddedColorBarProps = {
  legend: TilesLegendResponse;
  // Labels the range in the units shown; the legend itself is in the variable's stored units
  mapping?: TeehrMapping | null;
};

// Bar and label sizes are fixed in GriddedColorBar.module.css
const TICK_COUNT = 5;
const GRADIENT_STOPS = 32;

type Tick = { value: number; position: number };

// Exponent form keeps very small values to a fixed label width
const formatTick = (value: number): string =>
  value !== 0 && Math.abs(value) < 1e-3
    ? value.toExponential(2)
    : Number(value.toPrecision(3)).toString();

// Class breaks as NOHRSC labels them: two decimals below 1, two significant figures below 100,
// whole numbers above (in inches, 0.04, 0.39, 3.9, 39, 197)
const formatClassBreak = (value: number): string => {
  const magnitude = Math.abs(value);
  if (magnitude < 1) return Number(value.toFixed(2)).toString();
  if (magnitude < 100) return Number(value.toPrecision(2)).toString();
  return Math.round(value).toString();
};

const percent = (fraction: number) => `${fraction * 100}%`;

// Continuous: a smooth gradient sampled from the legend's stops, with evenly spaced ticks
const continuousScale = (legend: TilesLegendResponse) => {
  const [min, max] = legend.colorscalerange;
  const { stops } = legend;
  const sampled = Array.from(
    { length: GRADIENT_STOPS },
    (_, i) => stops[Math.round((i / (GRADIENT_STOPS - 1)) * (stops.length - 1))]
  );
  const gradient = `linear-gradient(to top, ${sampled
    .map((s, i) => `${s.color} ${percent(i / (GRADIENT_STOPS - 1))}`)
    .join(', ')})`;
  const ticks: Tick[] = Array.from({ length: TICK_COUNT }, (_, i) => ({
    value: min + (i / (TICK_COUNT - 1)) * (max - min),
    position: i / (TICK_COUNT - 1),
  }));
  return { gradient, ticks };
};

// Classed: one equal-height swatch per class, however wide its range, labeled at the breaks.
// An open-ended top class has no upper label: the label under it already says where it starts.
const classedScale = (classes: LegendClass[], topIsOpenEnded: boolean) => {
  const n = classes.length;
  const gradient = `linear-gradient(to top, ${classes
    .map((c, i) => `${c.color} ${percent(i / n)} ${percent((i + 1) / n)}`)
    .join(', ')})`;
  const ticks: Tick[] = [
    ...classes.map((c, i) => ({ value: c.min, position: i / n })),
    ...(topIsOpenEnded ? [] : [{ value: classes[n - 1].max, position: 1 }]),
  ];
  return { gradient, ticks };
};

const GriddedColorBar = ({ legend, mapping }: GriddedColorBarProps) => {
  const units = mapping?.units ?? legend.units;
  const shown = (value: number) => (mapping ? mapping.toDisplay(value) : value);
  // Unset or 'extend' draws values above the max in the top color
  const topIsOpenEnded = legend.abovemaxcolor == null || legend.abovemaxcolor === 'extend';
  const classed = legend.type === 'classed';
  const { gradient, ticks } = classed
    ? classedScale(legend.classes, topIsOpenEnded)
    : continuousScale(legend);

  return (
    <div className={classed ? `${styles.root} ${styles.classed}` : styles.root}>
      {units && (
        <Text size="xs" fw={600} mb={6}>
          {units}
        </Text>
      )}
      <div className={styles.scale}>
        <div className={styles.bar} style={{ background: gradient }} />
        <div className={styles.labels}>
          {ticks.map(({ value, position }, i) => (
            <span key={i} className={styles.tick} style={{ bottom: percent(position) }}>
              {classed
                ? formatClassBreak(shown(value))
                : i === ticks.length - 1 && topIsOpenEnded
                  ? `≥ ${formatTick(shown(value))}`
                  : formatTick(shown(value))}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
};

export default GriddedColorBar;
