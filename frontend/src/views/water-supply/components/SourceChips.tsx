import { Chip, Group } from '@mantine/core';

import { usePlotScheme } from '@/shared/hooks/usePlotScheme';

import { getSourceColor, type WaterSupplySource } from '../sources';

type SourceChipsProps = {
  sources: readonly WaterSupplySource[];
  selectedSources: readonly WaterSupplySource[];
  onChange: (prefixes: string[]) => void;
};

/**
 * Toggles which of a location's sources are shown. Each is in its source's chart
 * color, so the chips also key the colors of the chart and the source ID badges.
 */
export const SourceChips = ({ sources, selectedSources, onChange }: SourceChipsProps) => {
  const scheme = usePlotScheme();
  return (
    <Chip.Group multiple value={selectedSources.map(({ prefix }) => prefix)} onChange={onChange}>
      <Group gap={4} wrap="nowrap">
        {sources.map((source) => (
          <Chip
            key={source.prefix}
            value={source.prefix}
            size="xs"
            color={getSourceColor(source, scheme)}
          >
            {source.label}
          </Chip>
        ))}
      </Group>
    </Chip.Group>
  );
};
