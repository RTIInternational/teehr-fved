import { Badge, Group, Stack, Text } from '@mantine/core';
import { IconChartLine } from '@tabler/icons-react';

import { getSourceLabel } from '../sources';

type LocationSourcesProps = {
  sourceIds: string[];
};

/** The selected site's forecast sources, until its time series can be shown. */
export const LocationSources = ({ sourceIds }: LocationSourcesProps) => (
  <Stack h="100%" align="center" justify="center" gap="sm" p="md">
    <IconChartLine size={32} stroke={1.5} color="var(--mantine-color-dimmed)" />
    <Text fw={600} c="dimmed">
      Forecast time series coming soon
    </Text>
    {sourceIds.length > 0 ? (
      <Stack gap={4} align="center">
        <Text size="sm" c="dimmed">
          Forecast sources at this site:
        </Text>
        <Group gap="xs" justify="center">
          {sourceIds.map((sourceId) => (
            <Badge key={sourceId} variant="light" tt="none">
              {getSourceLabel(sourceId)} · {sourceId}
            </Badge>
          ))}
        </Group>
      </Stack>
    ) : (
      <Text size="sm" c="dimmed">
        No forecast sources found for this site.
      </Text>
    )}
  </Stack>
);
