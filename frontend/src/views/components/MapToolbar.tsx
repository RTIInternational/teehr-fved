import { ActionIcon, Paper, Tooltip, useMantineTheme } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { IconZoomScan } from '@tabler/icons-react';

import { useMap } from '@/core/map';

import styles from './MapToolbar.module.css';

/** A lat/lon extent: [west, south, east, north]. */
export type MapExtent = [number, number, number, number];

type MapToolbarProps = {
  /** The view's data extent; null or omitted while it has none (the button is disabled). */
  dataExtent?: MapExtent | null;
};

// Room around a fitted extent, on top of the map's own padding (e.g. the dock).
// The extra space at the toolbar's edge keeps the extent from sitting under it.
const MARGIN = 48;
const TOOLBAR_SPACE = 56;
// A lone location (or a tiny extent) would otherwise zoom to street level
const MAX_ZOOM = 12;

/** Map tools shared by every map view: top-center on wide screens, the right edge on narrow ones. */
export const MapToolbar = ({ dataExtent = null }: MapToolbarProps) => {
  const map = useMap();
  const theme = useMantineTheme();
  const isNarrow = useMediaQuery(`(max-width: ${theme.breakpoints.sm})`);

  const canZoom = Boolean(map && dataExtent);
  const zoomToData = () => {
    if (!map || !dataExtent) return;
    map.fitBounds(dataExtent, {
      padding: {
        top: MARGIN + (isNarrow ? 0 : TOOLBAR_SPACE),
        right: MARGIN + (isNarrow ? TOOLBAR_SPACE : 0),
        bottom: MARGIN,
        left: MARGIN,
      },
      maxZoom: MAX_ZOOM,
    });
  };

  return (
    <Paper className={styles.toolbar} shadow="sm" radius="md">
      <ActionIcon.Group orientation={isNarrow ? 'vertical' : 'horizontal'}>
        <Tooltip
          label={canZoom ? 'Zoom to data extent' : 'No data extent to zoom to'}
          position={isNarrow ? 'left' : 'bottom'}
        >
          {/* data-disabled rather than disabled, so the tooltip still shows */}
          <ActionIcon
            variant="default"
            size="lg"
            aria-label="Zoom to data extent"
            data-disabled={!canZoom || undefined}
            aria-disabled={!canZoom}
            onClick={zoomToData}
          >
            <IconZoomScan size={18} />
          </ActionIcon>
        </Tooltip>
      </ActionIcon.Group>
    </Paper>
  );
};
