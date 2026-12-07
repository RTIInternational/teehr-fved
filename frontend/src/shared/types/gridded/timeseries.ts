// Null datasets means all of them; null dates mean up to 3 years before the map's date
export type GriddedTimeseriesFilters = {
  datasets: string[] | null;
  start_date: string | null;
  end_date: string | null;
};
