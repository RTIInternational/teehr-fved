import { Alert } from '@mantine/core';
import {
  IconAlertTriangle,
  IconChartLine,
  IconInfoCircle,
  IconMapPin,
  IconTable,
} from '@tabler/icons-react';
import { useCallback, useMemo } from 'react';

import { flyToInView, useMap } from '@/core/map';
import type { MapLocation } from '@/shared/types/locations';
import { pointsExtent } from '@/shared/utils/geojson';
import { LocationSearch } from '@/views/components/LocationSearch';
import { MapDataDock } from '@/views/components/MapDataDock';
import { MapViewLayout } from '@/views/components/MapViewLayout';

import { SourceIdBadges } from './components/SourceIdBadges';
import { WaterSupplyForecastPanel } from './components/WaterSupplyForecastPanel';
import { WaterSupplyMapLayers } from './components/WaterSupplyMapLayers';
import { WaterSupplyMetricsPanel } from './components/WaterSupplyMetricsPanel';
import { ActionTypes, useDashboard } from './DashboardContext';
import { DashboardProvider } from './DashboardProvider';
import { useWaterSupplyLocations } from './hooks/useWaterSupplyLocations';

const WaterSupplyContent = () => {
  const map = useMap();
  const { state, dispatch } = useDashboard();
  const { selectedLocation, error } = state;
  const sites = useWaterSupplyLocations();

  const loading = sites.isFetching ? 'Loading locations…' : null;
  const dataExtent = useMemo(() => pointsExtent(sites.data?.locations), [sites.data?.locations]);
  const noLocations = sites.isSuccess && sites.data.locations.features.length === 0;

  const selectLocation = useCallback(
    (location: MapLocation | null) =>
      dispatch({ type: ActionTypes.SELECT_LOCATION, payload: location }),
    [dispatch]
  );

  const handleMapError = useCallback(
    (message: string) => dispatch({ type: ActionTypes.SET_ERROR, payload: message }),
    [dispatch]
  );

  const handleSearchSelect = useCallback(
    (location: MapLocation) => {
      selectLocation(location);
      if (!map) return;
      flyToInView(map, {
        center: location.coordinates,
        zoom: Math.max(map.getZoom(), 10),
        duration: 700,
        essential: true,
      });
    },
    [map, selectLocation]
  );

  const sourceIds = selectedLocation
    ? (sites.data?.sourceIdsByLocation[selectedLocation.primary_location_id] ?? [])
    : [];

  return (
    <MapViewLayout
      loading={loading}
      dataExtent={dataExtent}
      mapLayers={
        <WaterSupplyMapLayers
          locations={sites.data?.locations}
          selectedLocationId={selectedLocation?.primary_location_id ?? null}
          onSelect={selectLocation}
          onError={handleMapError}
        />
      }
      topRight={
        <>
          {error && (
            <Alert
              w="100%"
              color="red"
              title="Error"
              icon={<IconAlertTriangle size={18} />}
              withCloseButton
              closeButtonLabel="Dismiss error"
              onClose={() => dispatch({ type: ActionTypes.CLEAR_ERROR })}
            >
              {error}
            </Alert>
          )}
          {sites.isError && (
            <Alert
              w="100%"
              color="red"
              title="Couldn't load locations"
              icon={<IconAlertTriangle size={18} />}
            >
              {sites.error.message}
            </Alert>
          )}
          {noLocations && (
            <Alert w="100%" color="gray" icon={<IconInfoCircle size={18} />}>
              No water supply forecast locations found.
            </Alert>
          )}
          <LocationSearch locations={sites.data?.locations} onSelect={handleSearchSelect} />
        </>
      }
      bottom={
        <MapDataDock
          icon={<IconMapPin size={18} style={{ flexShrink: 0 }} />}
          placeholder={!selectedLocation && 'Select a location on the map to view its forecasts.'}
          title={selectedLocation?.name}
          subtitle={sourceIds.length > 0 && <SourceIdBadges sourceIds={sourceIds} withTooltip />}
          onClose={() => selectLocation(null)}
          closeLabel="Clear selected location"
          sections={
            selectedLocation
              ? [
                  {
                    value: 'forecasts',
                    label: 'Forecasts',
                    icon: <IconChartLine size={16} />,
                    content: (
                      <WaterSupplyForecastPanel
                        key={selectedLocation.primary_location_id}
                        locationId={selectedLocation.primary_location_id}
                        sourceIds={sourceIds}
                      />
                    ),
                  },
                  {
                    value: 'metrics',
                    label: 'Metrics',
                    icon: <IconTable size={16} />,
                    content: (
                      <WaterSupplyMetricsPanel
                        key={selectedLocation.primary_location_id}
                        locationId={selectedLocation.primary_location_id}
                        sourceIds={sourceIds}
                      />
                    ),
                  },
                ]
              : []
          }
        />
      }
    />
  );
};

/** Water supply forecast sites on the shared map. */
export const WaterSupplyView = () => (
  <DashboardProvider>
    <WaterSupplyContent />
  </DashboardProvider>
);
