import { Group, Paper, ScrollArea, Stack, Text } from '@mantine/core';

import { teehrMapping } from '@/shared/api/gridded/variableAttrs';
import { useTilesLegend } from '@/shared/queries/gridded/tiles';
import { useVariableAttrs } from '@/shared/queries/gridded/variableAttrs';

import { useCurrentTimestep } from '../hooks/useCurrentTimestep';
import { useDatasetVariable } from '../hooks/useDatasetVariable';
import { useGriddedStyle } from '../hooks/useGriddedStyle';
import { useOverlayLegends } from '../hooks/useOverlayLegends';
import { useSnowStore } from '../store';
import { datasetLabel } from '../utils/datasetNames';
import { displayMapping } from '../utils/displayUnits';
import GriddedColorBar from './GriddedColorBar';

/** Color bar for the gridded layer plus the legends of active overlays. */
export const SnowLegend = () => {
  const dataset = useSnowStore((state) => state.mapFilters.dataset);
  const variable = useSnowStore((state) => state.mapFilters.variable);
  const activeOverlays = useSnowStore((state) => state.activeOverlays);

  const tilesLegend = useTilesLegend(dataset, useDatasetVariable(), useGriddedStyle());
  const overlayLegends = useOverlayLegends(activeOverlays);
  const variableAttrs = useVariableAttrs(dataset);
  const timestep = useCurrentTimestep();

  const colorLegend = dataset && variable ? tilesLegend.data : undefined;
  if (!colorLegend && overlayLegends.length === 0) return null;

  return (
    <Paper shadow="sm" radius="md" p="xs" withBorder>
      <ScrollArea.Autosize mah="40dvh">
        <Stack gap="sm">
          {/* What the map shows and when, in view even with the Layers panel closed */}
          {colorLegend && (
            <div>
              <Text size="xs" fw={600}>
                {dataset && datasetLabel(dataset)}
              </Text>
              {timestep && (
                <Text size="xs" c="dimmed">
                  {timestep.slice(0, 10)}
                </Text>
              )}
            </div>
          )}
          {colorLegend && (
            <GriddedColorBar
              legend={colorLegend}
              mapping={
                variable
                  ? displayMapping(teehrMapping(variable, variableAttrs.data?.[variable]))
                  : null
              }
            />
          )}
          {overlayLegends.map(({ id, label, entries }) => (
            <Stack key={id} gap={2}>
              <Text size="xs" fw={600}>
                {label}
              </Text>
              {entries.map((entry) => (
                <Group key={entry.label} gap={4} wrap="nowrap">
                  <img
                    src={`data:${entry.contentType};base64,${entry.imageData}`}
                    width={entry.width}
                    height={entry.height}
                    alt=""
                  />
                  <Text size="xs">{entry.label}</Text>
                </Group>
              ))}
            </Stack>
          ))}
        </Stack>
      </ScrollArea.Autosize>
    </Paper>
  );
};
