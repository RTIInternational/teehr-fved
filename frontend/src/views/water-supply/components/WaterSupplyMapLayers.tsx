import { Box } from '@mantine/core';
import type { FeatureCollection, Point } from 'geojson';

import { MapPopupField, MapPopupNote, MapPopupTitle } from '@/core/map';
import type { MapLocation } from '@/shared/types/locations';
import { BRAND_COLORS } from '@/theme';
import { LocationPointsLayer, type HoveredLocation } from '@/views/components/LocationPointsLayer';

import { SourceIdBadges } from './SourceIdBadges';

const LocationHoverContent = ({ hovered: { location } }: { hovered: HoveredLocation }) => {
  const [lon, lat] = location.coordinates;
  return (
    <>
      <MapPopupTitle>{location.name}</MapPopupTitle>
      {/* MapLibre hands back the source IDs joined into one string */}
      <Box my={4}>
        <SourceIdBadges sourceIds={location.secondary_location_id?.split(', ') ?? []} />
      </Box>
      <MapPopupField label="Lat">{lat.toFixed(4)}</MapPopupField>
      <MapPopupField label="Lon">{lon.toFixed(4)}</MapPopupField>
      <MapPopupNote>Click to select</MapPopupNote>
    </>
  );
};

type WaterSupplyMapLayersProps = {
  locations: FeatureCollection<Point> | undefined;
  selectedLocationId: string | null;
  onSelect: (location: MapLocation | null) => void;
  onError: (message: string) => void;
};

/** Draws water supply forecast sites on the shared map. */
export const WaterSupplyMapLayers = ({
  locations,
  selectedLocationId,
  onSelect,
  onError,
}: WaterSupplyMapLayersProps) => (
  <LocationPointsLayer
    id="water-supply-locations"
    label="Water supply"
    locations={locations}
    // One fixed set of locations, so the map keeps the extent the user arrived with.
    locationsKey="water-supply"
    circleColor={BRAND_COLORS.primary}
    selectedLocationId={selectedLocationId}
    onSelect={onSelect}
    onError={onError}
    renderHover={(hovered) => <LocationHoverContent hovered={hovered} />}
  />
);
