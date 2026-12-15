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
import LocationMetrics from '@/shared/components/LocationMetrics';
import MapFilterButton from '@/shared/components/MapFilterButton';
import MapLegend from '@/shared/components/MapLegend';
import TimeseriesComponent from '@/shared/components/TimeseriesComponent';
import { useMetricLocations } from '@/shared/queries/metrics';
import type { MapLocation } from '@/shared/types/locations';
import { pointsExtent } from '@/shared/utils/geojson';
import { LocationSearch } from '@/views/components/LocationSearch';
import { MapDataDock } from '@/views/components/MapDataDock';
import { MapViewLayout } from '@/views/components/MapViewLayout';

import { StreamflowMapLayers } from './components/StreamflowMapLayers';
import TimeseriesControls from './components/TimeseriesControls';
import { ActionTypes, useDashboard } from './DashboardContext';
import { DashboardProvider } from './DashboardProvider';
import { useFilters } from './hooks/useFilters';
import { useInitialFilters } from './hooks/useInitialFilters';
import { useLocationSelection } from './hooks/useLocationSelection';

const TABLES = ['fcst_metrics_by_location', 'fcst_metrics_by_lead_time_bins'];

const StreamflowContent = () => {
  const map = useMap();
  const { state, dispatch } = useDashboard();
  const { selectLocation, selectedLocation } = useLocationSelection();
  const { mapFilters, updateMapFilters, timeseriesFilters, updateTimeseriesFilters } = useFilters();

  const filterOptions = useInitialFilters(TABLES[0]);

  const { configuration, variable } = mapFilters;
  const locationFilters = useMemo(
    () => (configuration && variable ? { table: TABLES[0], configuration, variable } : undefined),
    [configuration, variable]
  );
  const locations = useMetricLocations(locationFilters);
  const locationsKey = locationFilters ? `${configuration}|${variable}` : null;

  // Filter options come first: the locations query waits for their defaults.
  const loading =
    filterOptions.configurations.isLoading || filterOptions.variables.isLoading
      ? 'Loading filters…'
      : locations.isFetching
        ? 'Loading locations…'
        : null;
  const dataExtent = useMemo(() => pointsExtent(locations.data), [locations.data]);
  const noLocations = locations.isSuccess && locations.data.features.length === 0;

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

  // Request the plot as soon as a location is selected, using the current filters.
  const autoRequestFilters = useMemo(() => {
    const { primary, secondary } = timeseriesFilters;
    if (
      !selectedLocation ||
      !primary.variables.length ||
      !secondary.variables.length ||
      !secondary.configurations.length
    ) {
      return null;
    }
    return { primary_location_id: selectedLocation.primary_location_id, primary, secondary };
  }, [selectedLocation, timeseriesFilters]);

  return (
    <MapViewLayout
      loading={loading}
      dataExtent={dataExtent}
      mapLayers={
        <StreamflowMapLayers
          locations={locations.data}
          locationsKey={locationsKey}
          metricName={mapFilters.metricName}
          selectedLocationId={selectedLocation?.primary_location_id ?? null}
          onSelect={selectLocation}
          onError={handleMapError}
        />
      }
      topLeft={<MapLegend metric={mapFilters.metricName} />}
      topRight={
        <>
          {state.error && (
            <Alert
              w="100%"
              color="red"
              title="Error"
              icon={<IconAlertTriangle size={18} />}
              withCloseButton
              closeButtonLabel="Dismiss error"
              onClose={() => dispatch({ type: ActionTypes.CLEAR_ERROR })}
            >
              {state.error}
            </Alert>
          )}
          {locations.isError && (
            <Alert
              w="100%"
              color="red"
              title="Couldn't load locations"
              icon={<IconAlertTriangle size={18} />}
            >
              {locations.error.message}
            </Alert>
          )}
          {noLocations && (
            <Alert w="100%" color="gray" icon={<IconInfoCircle size={18} />}>
              No locations for {configuration} / {variable}. Try other map display settings.
            </Alert>
          )}
          <LocationSearch locations={locations.data} onSelect={handleSearchSelect} />
          <MapFilterButton
            tables={TABLES}
            mapFilters={mapFilters}
            updateMapFilters={updateMapFilters}
          />
        </>
      }
      bottom={
        <MapDataDock
          icon={<IconMapPin size={18} style={{ flexShrink: 0 }} />}
          placeholder={
            !selectedLocation && 'Select a location on the map to view its time series and metrics.'
          }
          title={selectedLocation?.name}
          subtitle={[selectedLocation?.primary_location_id, selectedLocation?.secondary_location_id]
            .filter(Boolean)
            .join(' · ')}
          onClose={() => selectLocation(null)}
          closeLabel="Clear selected location"
          sections={
            selectedLocation
              ? [
                  {
                    value: 'timeseries',
                    label: 'Time Series',
                    icon: <IconChartLine size={16} />,
                    content: (
                      <TimeseriesComponent
                        key={selectedLocation.primary_location_id}
                        state={state}
                        Controls={TimeseriesControls}
                        autoRequestFilters={autoRequestFilters}
                        controlsProps={{
                          table: TABLES[0],
                          timeseriesFilters,
                          updateTimeseriesFilters,
                          selectedLocation,
                          mapFilters,
                        }}
                      />
                    ),
                  },
                  {
                    value: 'metrics',
                    label: 'Metrics',
                    icon: <IconTable size={16} />,
                    content: (
                      <LocationMetrics
                        key={selectedLocation.primary_location_id}
                        selectedLocation={selectedLocation}
                        tables={TABLES}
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

/** Streamflow forecast locations, time series and metrics on the shared map. */
export const StreamflowView = () => (
  <DashboardProvider>
    <StreamflowContent />
  </DashboardProvider>
);
