import { Badge, Group, Tooltip, type MantineSize } from '@mantine/core';

import { usePlotScheme } from '@/shared/hooks/usePlotScheme';

import { getLocationIdLabel, getLocationIdSources, getSourceColor } from '../sources';

type SourceIdBadgesProps = {
  /** A site's source location IDs, e.g. 'cnrfc-FOLC1'. */
  sourceIds: readonly string[];
  size?: MantineSize;
  /** Name each badge's source on hover; leave off where the badges are themselves in a hover popup. */
  withTooltip?: boolean;
};

/**
 * A site's source location IDs as badges in each source's chart color, showing
 * the source's own ID (e.g. "FOLC1") rather than the prefixed one. An ID shared
 * by several sources takes the first one's color.
 */
export const SourceIdBadges = ({
  sourceIds,
  size = 'xs',
  withTooltip = false,
}: SourceIdBadgesProps) => {
  const scheme = usePlotScheme();
  return (
    <Group gap={4}>
      {sourceIds.map((id) => {
        const [source] = getLocationIdSources(id);
        return (
          <Tooltip
            key={id}
            label={`${source ? getLocationIdLabel(source) : 'Unknown source'} location ID`}
            disabled={!withTooltip}
            withArrow
          >
            <Badge
              size={size}
              variant="light"
              color={source ? getSourceColor(source, scheme) : 'gray'}
            >
              {source ? id.slice(source.prefix.length + 1) : id}
            </Badge>
          </Tooltip>
        );
      })}
    </Group>
  );
};
