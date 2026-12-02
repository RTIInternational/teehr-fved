import type { Feature, FeatureCollection, Point } from 'geojson';
import maplibregl, { type MapLayerMouseEvent, type MapMouseEvent } from 'maplibre-gl';
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react';

import { MapPopup, useMap } from '@/core/map';
import type { MapLocation } from '@/shared/types/locations';
import type { MapMetric } from '@/shared/types/maps';
import { sanitizeLocationFeatures, toMapLocation } from '@/shared/utils/locationFeatures';
import { isLngLatTuple } from '@/shared/utils/mapMetrics';

const EMPTY_COLLECTION: FeatureCollection<Point> = { type: 'FeatureCollection', features: [] };

const selectedFilter = (locationId: string | null): maplibregl.FilterSpecification => [
  '==',
  ['get', 'primary_location_id'],
  locationId ?? '',
];

export type HoveredLocation = {
  location: MapLocation;
  /** The feature's properties, e.g. its metric values. */
  properties: Record<string, unknown>;
};

export type CircleColor = maplibregl.DataDrivenPropertyValueSpecification<string>;

type LocationPointsLayerProps = {
  /** Prefix for the MapLibre source and layer ids; unique per view. */
  id: string;
  /** Names the view in console warnings about invalid features. */
  label: string;
  locations: FeatureCollection<Point> | undefined;
  /** Identifies the query behind `locations`; a change fits the map to the new data. */
  locationsKey: string | null;
  circleColor: CircleColor;
  /** Property whose clamped values are reported, if the points are colored by a metric. */
  metricName?: MapMetric;
  selectedLocationId: string | null;
  onSelect: (location: MapLocation | null) => void;
  onError: (message: string) => void;
  /** Content of the popup shown while a point is hovered. */
  renderHover: (hovered: HoveredLocation) => ReactNode;
};

/**
 * Draws selectable location points on the shared map. Features need a
 * `primary_location_id` property; `name` and `secondary_location_id` are
 * optional. Everything it adds is derived from props and removed on unmount,
 * so remounting with the same props reproduces the same map.
 */
export const LocationPointsLayer = ({
  id,
  label,
  locations,
  locationsKey,
  circleColor,
  metricName,
  selectedLocationId,
  onSelect,
  onError,
  renderHover,
}: LocationPointsLayerProps) => {
  const map = useMap();
  const [hovered, setHovered] = useState<HoveredLocation | null>(null);

  const sourceId = id;
  const layerId = id;
  const selectedLayerId = `${id}-selected`;

  const handleSelect = useEffectEvent((location: MapLocation | null) => onSelect(location));
  const handleError = useEffectEvent((message: string) => onError(message));

  // Source, layers and interaction handlers live as long as the map does.
  useEffect(() => {
    if (!map) return;

    map.addSource(sourceId, { type: 'geojson', data: EMPTY_COLLECTION });
    map.addLayer({
      id: layerId,
      type: 'circle',
      source: sourceId,
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, 6, 8, 9, 12, 12],
        'circle-stroke-width': 1,
        'circle-stroke-color': 'black',
        'circle-opacity': 0.8,
      },
    });
    map.addLayer({
      id: selectedLayerId,
      type: 'circle',
      source: sourceId,
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, 8, 8, 11, 12, 14],
        'circle-stroke-width': 2,
        'circle-stroke-color': 'black',
        'circle-opacity': 1,
      },
      filter: selectedFilter(null),
    });

    const onLocationClick = (event: MapLayerMouseEvent) => {
      const feature = event.features?.[0] as Feature<Point> | undefined;
      if (!feature) return;
      const location = toMapLocation(feature);
      if (location) handleSelect(location);
    };

    // mousemove rather than mouseenter, so moving straight onto an overlapping
    // neighbour updates the popup. Same feature, same state: no re-render.
    const onLocationMove = (event: MapLayerMouseEvent) => {
      map.getCanvas().style.cursor = 'pointer';
      const feature = event.features?.[0] as Feature<Point> | undefined;
      if (!feature || !isLngLatTuple(feature.geometry.coordinates)) return;
      const location = toMapLocation(feature);
      if (!location) return;
      setHovered((current) =>
        current?.location.primary_location_id === location.primary_location_id
          ? current
          : { location, properties: feature.properties ?? {} }
      );
    };

    const onLocationLeave = () => {
      map.getCanvas().style.cursor = '';
      setHovered(null);
    };

    // A click away from every location clears the selection.
    const onMapClick = (event: MapMouseEvent) => {
      const hits = map.queryRenderedFeatures(event.point, { layers: [layerId] });
      if (hits.length === 0) handleSelect(null);
    };

    const onMapError = (event: maplibregl.ErrorEvent & { sourceId?: string }) => {
      if (event.sourceId !== sourceId) return;
      handleError(`Map error: ${event.error?.message || 'Unknown error'}`);
    };

    map.on('click', layerId, onLocationClick);
    map.on('mousemove', layerId, onLocationMove);
    map.on('mouseleave', layerId, onLocationLeave);
    map.on('click', onMapClick);
    map.on('error', onMapError);

    return () => {
      map.off('click', layerId, onLocationClick);
      map.off('mousemove', layerId, onLocationMove);
      map.off('mouseleave', layerId, onLocationLeave);
      map.off('click', onMapClick);
      map.off('error', onMapError);
      map.getCanvas().style.cursor = '';
      // The map may already be gone when the whole app unmounts.
      try {
        if (map.getLayer(selectedLayerId)) map.removeLayer(selectedLayerId);
        if (map.getLayer(layerId)) map.removeLayer(layerId);
        if (map.getSource(sourceId)) map.removeSource(sourceId);
      } catch {
        // Nothing left to clean up.
      }
    };
  }, [map, sourceId, layerId, selectedLayerId]);

  useEffect(() => {
    if (!map) return;
    const source = map.getSource<maplibregl.GeoJSONSource>(sourceId);
    if (!source) return;

    if (!locations?.features) {
      source.setData(EMPTY_COLLECTION);
      return;
    }

    const sanitized = sanitizeLocationFeatures(locations, metricName, label);
    if (locations.features.length > 0 && sanitized.features.length === 0) {
      handleError('Location data format is invalid - no valid features found');
    }
    source.setData(sanitized);
  }, [map, sourceId, locations, metricName, label]);

  useEffect(() => {
    if (!map) return;
    map.setPaintProperty(layerId, 'circle-color', circleColor);
    map.setPaintProperty(selectedLayerId, 'circle-color', circleColor);
  }, [map, layerId, selectedLayerId, circleColor]);

  useEffect(() => {
    if (!map) return;
    map.setFilter(selectedLayerId, selectedFilter(selectedLocationId));
  }, [map, selectedLayerId, selectedLocationId]);

  // Fit to the data when the query changes, but not for the first data this view
  // shows: that extent comes from the bbox the user returned with.
  const fittedKeyRef = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!map || !locations?.features?.length) return;
    if (fittedKeyRef.current === undefined) {
      fittedKeyRef.current = locationsKey;
      return;
    }
    if (fittedKeyRef.current === locationsKey) return;
    fittedKeyRef.current = locationsKey;

    const bounds = new maplibregl.LngLatBounds();
    for (const feature of locations.features) {
      const coordinates = feature.geometry?.coordinates;
      if (isLngLatTuple(coordinates)) bounds.extend(coordinates);
    }
    if (!bounds.isEmpty()) {
      map.fitBounds(bounds, { padding: 50, duration: 700, maxZoom: 14 });
    }
  }, [map, locations, locationsKey]);

  return (
    hovered && <MapPopup lngLat={hovered.location.coordinates}>{renderHover(hovered)}</MapPopup>
  );
};
