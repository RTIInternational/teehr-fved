import { useMemo } from 'react';

import { useMetricsByLocation } from '@/shared/queries/metrics';

import { WATER_SUPPLY_METRICS_TABLE, buildSourceMetrics } from '../utils/metrics';

/** A site's water supply forecast metrics, by source, window and issue month. */
export const useWaterSupplyMetrics = (locationId: string) => {
  const metrics = useMetricsByLocation(locationId, WATER_SUPPLY_METRICS_TABLE);
  const bySource = useMemo(() => buildSourceMetrics(metrics.data ?? []), [metrics.data]);

  return { bySource, isLoading: metrics.isLoading, error: metrics.error };
};
