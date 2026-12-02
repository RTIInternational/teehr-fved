import type { FeatureCollection, Point } from 'geojson';
import { useMemo } from 'react';

import { MapPopupField, MapPopupNote, MapPopupTitle } from '@/core/map';
import type { MapLocation } from '@/shared/types/locations';
import type { MapMetric } from '@/shared/types/maps';
import { getMetricColorExpression, getMetricLabel } from '@/shared/utils/mapMetrics';
import { LocationPointsLayer, type HoveredLocation } from '@/views/components/LocationPointsLayer';

const DEFAULT_METRIC: MapMetric = 'relative_bias';

const LocationHoverContent = ({
  hovered: { location, properties },
  metric,
}: {
  hovered: HoveredLocation;
  metric: MapMetric;
}) => {
  const [lon, lat] = location.coordinates;
  const value = properties[metric];
  return (
    <>
      <MapPopupTitle>{location.name}</MapPopupTitle>
      <MapPopupField label="ID">{location.primary_location_id}</MapPopupField>
      <MapPopupField label="Lat">{lat.toFixed(4)}</MapPopupField>
      <MapPopupField label="Lon">{lon.toFixed(4)}</MapPopupField>
      <MapPopupField label={getMetricLabel(metric)}>
        {value !== null && value !== undefined ? Number(value).toFixed(3) : 'N/A'}
      </MapPopupField>
      <MapPopupNote>Click to select</MapPopupNote>
    </>
  );
};

type StreamflowMapLayersProps = {
  locations: FeatureCollection<Point> | undefined;
  /** Identifies the query behind `locations`; a change fits the map to the new data. */
  locationsKey: string | null;
  metricName: MapMetric | undefined;
  selectedLocationId: string | null;
  onSelect: (location: MapLocation | null) => void;
  onError: (message: string) => void;
};

/** Draws streamflow locations on the shared map, colored by the selected metric. */
export const StreamflowMapLayers = ({
  locations,
  locationsKey,
  metricName,
  selectedLocationId,
  onSelect,
  onError,
}: StreamflowMapLayersProps) => {
  const metric = metricName ?? DEFAULT_METRIC;
  const circleColor = useMemo(() => getMetricColorExpression(metric), [metric]);

  return (
    <LocationPointsLayer
      id="streamflow-locations"
      label="Streamflow"
      locations={locations}
      locationsKey={locationsKey}
      circleColor={circleColor}
      metricName={metric}
      selectedLocationId={selectedLocationId}
      onSelect={onSelect}
      onError={onError}
      renderHover={(hovered) => <LocationHoverContent hovered={hovered} metric={metric} />}
    />
  );
};
