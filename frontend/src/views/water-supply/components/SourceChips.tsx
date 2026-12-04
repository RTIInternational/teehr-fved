import { Chip, Group } from '@mantine/core';

import type { WaterSupplySource } from '../sources';

type SourceChipsProps = {
  sources: readonly WaterSupplySource[];
  selectedSources: readonly WaterSupplySource[];
  onChange: (prefixes: string[]) => void;
};

/** Toggles which of a location's sources are shown. */
export const SourceChips = ({ sources, selectedSources, onChange }: SourceChipsProps) => (
  <Chip.Group multiple value={selectedSources.map(({ prefix }) => prefix)} onChange={onChange}>
    <Group gap={4} wrap="nowrap">
      {sources.map(({ prefix, label }) => (
        <Chip key={prefix} value={prefix} size="xs">
          {label}
        </Chip>
      ))}
    </Group>
  </Chip.Group>
);
