import { Group, Loader, Text } from '@mantine/core';
import type { MapMouseEvent } from 'maplibre-gl';
import { useEffect, useEffectEvent, useState } from 'react';

import { MapPopup, MapPopupField, MapPopupNote, MapPopupTitle, useMap } from '@/core/map';
import { teehrMapping } from '@/shared/api/gridded/variableAttrs';
import { useEdrPointValue, type EdrPointArgs } from '@/shared/queries/gridded/edr';
import { useVariableAttrs } from '@/shared/queries/gridded/variableAttrs';
import type { PointQuery } from '@/shared/types/gridded/maps';

import { useCurrentTimestep } from '../hooks/useCurrentTimestep';
import { useSnowStore } from '../store';
import { displayMapping } from '../utils/displayUnits';
import { POLYGON_FILL_LAYER_ID } from '../utils/layerOrder';

type PointPopup = EdrPointArgs & {
  lngLat: [number, number];
  /** The dashboard query this popup belongs to; it closes once that is cleared or replaced. */
  query: PointQuery;
};

const formatValue = (
  value: unknown,
  toDisplay: (value: number) => number,
  units: string | null
) => {
  if (typeof value === 'number') return `${toDisplay(value).toFixed(2)}${units ? ` ${units}` : ''}`;
  if (typeof value === 'string') return value;
  return 'N/A';
};

/** The value at a clicked point, under its teehr name in the units the snow view shows. */
const PointValueContent = ({ point }: { point: EdrPointArgs }) => {
  const value = useEdrPointValue(point);
  const variableAttrs = useVariableAttrs(point.dataset);

  if (value.isPending) {
    return (
      <Group gap="xs" wrap="nowrap">
        <Loader size={14} />
        <Text size="xs" c="dimmed">
          Loading…
        </Text>
      </Group>
    );
  }
  if (value.isError) {
    return (
      <Text size="xs" c="var(--mantine-color-error)">
        Failed to retrieve value.
      </Text>
    );
  }

  const mapping = displayMapping(
    teehrMapping(point.variable, variableAttrs.data?.[point.variable])
  );
  return (
    <>
      <MapPopupTitle>{mapping.variable}</MapPopupTitle>
      <MapPopupField label="Value">
        {formatValue(value.data, mapping.toDisplay, mapping.units)}
      </MapPopupField>
      <MapPopupField label="Lat">{point.lat.toFixed(4)}</MapPopupField>
      <MapPopupField label="Lon">{point.lon.toFixed(4)}</MapPopupField>
      <MapPopupNote>{point.timestep}</MapPopupNote>
    </>
  );
};

/**
 * A click on the map (away from polygons, which take precedence) shows the
 * gridded value there and loads its time series.
 */
export const PointValueQuery = () => {
  const map = useMap();
  const dataset = useSnowStore((state) => state.mapFilters.dataset);
  const variable = useSnowStore((state) => state.mapFilters.variable);
  const clickedPoint = useSnowStore((state) => state.clickedPoint);
  const setClickedPoint = useSnowStore((state) => state.setClickedPoint);
  const timestep = useCurrentTimestep();
  // The popup keeps showing the dataset, variable and timestep it was opened for.
  const [point, setPoint] = useState<PointPopup | null>(null);
  // Same object as dispatched, so clearing the query anywhere (the dock's close
  // button, loading a polygon's time series) also closes the popup.
  const isOpen = point !== null && point.query === clickedPoint;

  const onMapClick = useEffectEvent((event: MapMouseEvent) => {
    if (!map) return;
    if (map.getLayer(POLYGON_FILL_LAYER_ID)) {
      const hits = map.queryRenderedFeatures(event.point, { layers: [POLYGON_FILL_LAYER_ID] });
      if (hits.length > 0) {
        setPoint(null);
        return;
      }
    }
    if (!dataset || !variable || !timestep) return;

    const { lng, lat } = event.lngLat;
    const query: PointQuery = { lon: lng, lat, time: timestep };
    setClickedPoint(query);
    setPoint({ dataset, variable, timestep, lon: lng, lat, lngLat: [lng, lat], query });
  });

  useEffect(() => {
    if (!map) return;
    const onClick = (event: MapMouseEvent) => onMapClick(event);
    map.on('click', onClick);
    return () => {
      map.off('click', onClick);
    };
  }, [map]);

  return (
    isOpen && (
      <MapPopup lngLat={point.lngLat} closeButton onClose={() => setPoint(null)} maxWidth="280px">
        <PointValueContent point={point} />
      </MapPopup>
    )
  );
};
