import type { FeatureCollection, MultiPolygon, Point, Polygon } from 'geojson';

export const isPointCollection = (data: FeatureCollection): data is FeatureCollection<Point> =>
  data.features.every((feature) => feature.geometry?.type === 'Point');

export const isPolygonCollection = (
  data: FeatureCollection
): data is FeatureCollection<Polygon | MultiPolygon> =>
  data.features.every(
    (feature) => feature.geometry?.type === 'Polygon' || feature.geometry?.type === 'MultiPolygon'
  );

/** The [west, south, east, north] box around a collection's points; null if it has none. */
export const pointsExtent = (
  data: FeatureCollection<Point> | undefined
): [number, number, number, number] | null => {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const feature of data?.features ?? []) {
    const [lon, lat] = feature.geometry?.coordinates ?? [];
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
    west = Math.min(west, lon);
    south = Math.min(south, lat);
    east = Math.max(east, lon);
    north = Math.max(north, lat);
  }
  return Number.isFinite(west) ? [west, south, east, north] : null;
};
