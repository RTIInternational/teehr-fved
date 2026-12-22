import { Alert } from '@mantine/core';
import { IconAlertTriangle, IconChartLine, IconListDetails } from '@tabler/icons-react';
import { useState } from 'react';

import { useDatasetBounds } from '@/shared/queries/gridded/tiles';
import { MapDataDock, type MapDataDockSection } from '@/views/components/MapDataDock';
import { MapViewLayout } from '@/views/components/MapViewLayout';

import GriddedPolygonPanel from './components/GriddedPolygonPanel';
import GriddedTimeseriesPanel from './components/GriddedTimeseriesPanel';
import { SnowLayersPopover } from './components/SnowLayersPopover';
import { SnowLegend } from './components/SnowLegend';
import { SnowMapLayers } from './components/SnowMapLayers';
import { useDatasetVariable } from './hooks/useDatasetVariable';
import { useSnowDefaults } from './hooks/useSnowDefaults';
import { useSnowDockHeader } from './hooks/useSnowDockHeader';
import { useSnowDockSection } from './hooks/useSnowDockSection';
import { useSnowLoading } from './hooks/useSnowLoading';
import { SnowStoreProvider, useSnowStore } from './store';

const SnowContent = () => {
  const dataset = useSnowStore((state) => state.mapFilters.dataset);
  // A map error belongs to this visit to the view, so it isn't kept in the store.
  const [error, setError] = useState<string | null>(null);
  const { section, setSection, hasAttributes } = useSnowDockSection();
  const dockHeader = useSnowDockHeader(section);

  useSnowDefaults();
  const loading = useSnowLoading();
  const datasetBounds = useDatasetBounds(dataset, useDatasetVariable());

  const sections: MapDataDockSection[] = [
    {
      value: 'timeseries',
      label: 'Time Series',
      icon: <IconChartLine size={16} />,
      content: <GriddedTimeseriesPanel />,
    },
  ];
  if (hasAttributes) {
    sections.unshift({
      value: 'attributes',
      label: 'Polygon Attributes',
      icon: <IconListDetails size={16} />,
      content: <GriddedPolygonPanel />,
    });
  }

  return (
    <MapViewLayout
      loading={loading}
      dataExtent={datasetBounds.data}
      mapLayers={<SnowMapLayers onError={setError} />}
      topLeft={<SnowLegend />}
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
              onClose={() => setError(null)}
            >
              {error}
            </Alert>
          )}
          <SnowLayersPopover />
        </>
      }
      bottom={
        <MapDataDock
          {...dockHeader}
          sections={sections}
          section={section}
          onSectionChange={setSection}
        />
      }
    />
  );
};

/** Gridded snow datasets, reference overlays and polygon attributes on the shared map. */
export const SnowView = () => (
  <SnowStoreProvider>
    <SnowContent />
  </SnowStoreProvider>
);
