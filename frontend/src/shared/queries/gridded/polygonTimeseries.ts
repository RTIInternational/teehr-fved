import { skipToken, useQuery } from '@tanstack/react-query';

import { getSecondaryTimeseries } from '@/shared/api/timeseries';
import type { GriddedTimeseriesFilters } from '@/shared/types/gridded/timeseries';
import { spanStart } from '@/shared/utils/timeseriesSpans';

type PolygonTimeseriesArgs = Omit<GriddedTimeseriesFilters, 'datasets'> & {
  datasets: string[];
  locationId?: string;
  variable: string | null;
  // End of the span: the map's date when the timeseries was loaded
  anchor?: string;
};

// Mean areal secondary timeseries of a polygon from the warehouse, one series per dataset
export const usePolygonTimeseries = ({
  locationId,
  datasets,
  variable,
  span,
  start_date,
  end_date,
  anchor,
}: PolygonTimeseriesArgs) => {
  const start = span ? anchor && spanStart(anchor, span) : start_date;
  const end = span ? anchor : end_date;

  return useQuery({
    queryKey: ['gridded', 'polygonTimeseries', locationId, datasets, variable, start, end],
    queryFn:
      locationId && variable && datasets.length > 0 && (!span || anchor)
        ? () =>
            getSecondaryTimeseries(locationId, {
              configuration: datasets,
              variable,
              start_date: start ?? undefined,
              end_date: end ?? undefined,
            })
        : skipToken,
  });
};
