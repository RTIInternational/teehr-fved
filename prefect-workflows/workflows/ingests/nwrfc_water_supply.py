"""Ingest NWRFC water supply forecasts and adjusted runoff observations."""
from datetime import date, datetime
from pathlib import Path
from typing import Dict, List, Union
import logging

import pandas as pd
from prefect import flow, get_run_logger
from teehr.utils.utils import remove_dir_if_exists

from utils.nwrfc_utils import (
    ESP0_PRODUCT,
    ESP10_PRODUCT,
    HEFS_PRODUCT,
    LOCATION_ID_PREFIX,
    NWRFC_TIME_ZONE,
    fetch_forecast_csv,
    fetch_runoff_file,
    list_runoff_files,
    parse_forecast_csv,
    parse_runoff_file,
)
from utils import water_supply_utils
from utils.water_supply_utils import KAF_TO_CUBIC_METERS, PRIMARY_COLUMNS, UNIT_NAME
from workflows.utils.common_utils import (
    get_primary_location_ids,
    get_secondary_location_ids,
    initialize_evaluation,
)
from workflows.utils.time_utils import local_time_to_utc


logging.getLogger("teehr").setLevel(logging.INFO)

FORECAST_CONFIGURATIONS = {
    ESP10_PRODUCT: "nwrfc_adjusted_esp10_forecast",
    HEFS_PRODUCT: "nwrfc_adjusted_hefs_forecast",
    ESP0_PRODUCT: "nwrfc_adjusted_esp0_forecast",
}
OBSERVED_CONFIGURATION_NAME = "nwrfc_adjusted_observed"
SEASONAL_VOLUME = "volume_0407_sum"
SEASONAL_CUMULATIVE_VOLUME = "volume_0407_cumsum"
MONTHLY_VOLUME = "volume_monthly_sum"


def complete_months(runoff: pd.DataFrame, water_year: int) -> pd.DataFrame:
    """A water year's complete monthly volumes in a runoff file.

    Months are complete once the file's run date is past their end.
    """
    water_year_start = pd.Timestamp(water_year - 1, 10, 1)
    return runoff[
        (runoff["value_time"] >= water_year_start)
        & (runoff["value_time"] < water_year_start + pd.DateOffset(years=1))
        & (runoff["value_time"] + pd.offsets.MonthBegin(1) <= runoff["run_date"])
    ]


def running_totals(runoff: pd.DataFrame, variable_name: str, water_year: int) -> pd.DataFrame:
    """A window's running totals from one daily runoff file.

    The file's months hold the volume through the day before its run date, so
    each total is stamped at the run date, like the month-end totals that
    other sources write at the start of the next month. Stations missing a
    month of the window so far are left out.
    """
    columns = ["station_id", "value_time", "value", "variable_name"]
    if runoff.empty:
        return pd.DataFrame(columns=columns)
    months = water_supply_utils.window_months(variable_name, water_year)
    run_date = runoff["run_date"].iloc[0]
    if run_date <= months[0] or run_date > months[-1] + pd.offsets.MonthBegin(1):
        return pd.DataFrame(columns=columns)
    elapsed = months[months < run_date]
    totals = (
        runoff[runoff["value_time"].isin(elapsed)]
        .groupby("station_id")["value"]
        .agg(["count", "sum"])
    )
    totals = totals[totals["count"] == len(elapsed)]
    return pd.DataFrame({
        "station_id": totals.index,
        "value_time": run_date,
        "value": totals["sum"].to_numpy(),
        "variable_name": variable_name,
    })


def format_observations(df: pd.DataFrame) -> pd.DataFrame:
    """Format station volumes in kaf, at local times, as primary timeseries."""
    df = df.copy()
    df["value_time"] = local_time_to_utc(df["value_time"], NWRFC_TIME_ZONE)
    df["value"] = df["value"] * KAF_TO_CUBIC_METERS
    df["reference_time"] = None
    df["configuration_name"] = OBSERVED_CONFIGURATION_NAME
    df["unit_name"] = UNIT_NAME
    df["location_id"] = LOCATION_ID_PREFIX + "-" + df["station_id"]
    return df[PRIMARY_COLUMNS]


def fetch_forecasts(station_ids: List[str], water_year: int) -> pd.DataFrame:
    """Every product's Apr-Jul forecasts for stations in a water year."""
    logger = get_run_logger()
    forecasts = []
    for station_id in station_ids:
        for product, configuration_name in FORECAST_CONFIGURATIONS.items():
            variable_name, df = parse_forecast_csv(fetch_forecast_csv(station_id, product, water_year))
            if variable_name is None:
                logger.info(f"No NWRFC {product} forecasts for {station_id} in water year {water_year}")
                continue
            forecasts.append(water_supply_utils.format_window_forecasts(
                df,
                variable_name,
                water_year,
                f"{LOCATION_ID_PREFIX}-{station_id}",
                configuration_name,
                NWRFC_TIME_ZONE,
            ))
    return pd.concat(forecasts, ignore_index=True) if forecasts else pd.DataFrame()


def fetch_observations(
    station_ids: List[str],
    water_year: int,
    runoff_files: pd.DataFrame,
) -> pd.DataFrame:
    """Monthly volumes, the Apr-Jul total and its daily running totals for a water year.

    Monthly volumes come from the water year's latest runoff file and running
    totals from each daily file in the window.
    """
    logger = get_run_logger()
    water_year_end = pd.Timestamp(water_year, 10, 1)
    in_water_year = runoff_files[
        (runoff_files["date"] > water_year_end - pd.DateOffset(years=1))
        & (runoff_files["date"] <= water_year_end)
    ]
    if in_water_year.empty:
        logger.info(f"No NWRFC runoff files for water year {water_year}")
        return pd.DataFrame()

    def read(file_name: str) -> pd.DataFrame:
        runoff = parse_runoff_file(fetch_runoff_file(file_name))
        return runoff[runoff["station_id"].isin(station_ids)]

    monthly = complete_months(read(in_water_year["file_name"].iloc[-1]), water_year)
    window = water_supply_utils.window_months(SEASONAL_VOLUME, water_year)
    daily_files = in_water_year[
        (in_water_year["date"] > window[0])
        & (in_water_year["date"] <= window[-1] + pd.offsets.MonthBegin(1))
    ].drop_duplicates("date", keep="last")
    running = [
        running_totals(read(file_name), SEASONAL_CUMULATIVE_VOLUME, water_year)
        for file_name in daily_files["file_name"]
    ]
    observations = pd.concat([
        monthly.assign(variable_name=MONTHLY_VOLUME),
        water_supply_utils.seasonal_volumes(
            monthly.rename(columns={"station_id": "location_id"}).assign(unit_name=UNIT_NAME),
            [SEASONAL_VOLUME],
            [],
            water_year,
        ).rename(columns={"location_id": "station_id"}),
        *running,
    ], ignore_index=True)
    return format_observations(observations[["station_id", "value_time", "value", "variable_name"]])


def fetch_water_year(
    water_year: int,
    forecast_station_ids: List[str],
    observed_station_ids: List[str],
    runoff_files: pd.DataFrame,
) -> Dict[str, pd.DataFrame]:
    """A water year's formatted forecasts and observations, by table name."""
    timeseries = {
        "secondary_timeseries": fetch_forecasts(forecast_station_ids, water_year),
        "primary_timeseries": fetch_observations(observed_station_ids, water_year, runoff_files),
    }
    return {table_name: df for table_name, df in timeseries.items() if not df.empty}


@flow(
    flow_run_name="ingest-nwrfc-water-supply",
    timeout_seconds=2 * 60 * 60
)
def ingest_nwrfc_water_supply(
    temp_dir_path: Union[str, Path],
    start_date: Union[str, date, datetime, None] = None,
    end_date: Union[str, date, datetime, None] = None,
    start_spark_cluster: bool = False,
) -> None:
    """NWRFC water supply forecast and observation ingest.

    Reads the Apr-Jul forecasts of each product (official ESP10, experimental
    HEFS, reference ESP0) and the adjusted runoff for whole water years, by
    default the previous and current ones, and upserts, so new issues and
    revised observations are picked up. From July on, the next water year is
    read too, since its forecasts start then. Use an earlier ``start_date`` to
    backfill (forecasts start in water year 2005, runoff files in 2016).
    """
    logger = get_run_logger()

    water_years = list(water_supply_utils.water_year_range(start_date, end_date))
    if pd.Timestamp(end_date or date.today()).month >= 7:
        water_years.append(water_years[-1] + 1)
    logger.info(f"Processing NWRFC water years {water_years[0]}-{water_years[-1]}")

    ev = initialize_evaluation(
        temp_dir_path=temp_dir_path,
        start_spark_cluster=start_spark_cluster,
        update_configs={
            "spark.sql.shuffle.partitions": "4"
        }
    )

    # Forecasts only for crosswalked stations, observations only for aliased
    # ones, so every row passes the warehouse location checks
    forecast_station_ids = get_secondary_location_ids(ev, LOCATION_ID_PREFIX)
    observed_station_ids = get_primary_location_ids(ev, LOCATION_ID_PREFIX)
    if not forecast_station_ids and not observed_station_ids:
        logger.warning("No NWRFC stations found in the location tables. Skipping.")
        ev.spark.stop()
        return
    logger.info(f"NWRFC forecast stations: {forecast_station_ids}")
    logger.info(f"NWRFC observation stations: {observed_station_ids}")

    cache_dir = Path(ev.cache_dir, "fetching", "nwrfc_water_supply")
    remove_dir_if_exists(cache_dir)

    runoff_files = list_runoff_files()
    # One water year at a time bounds memory for long backfills
    for water_year in water_years:
        timeseries = fetch_water_year(
            water_year, forecast_station_ids, observed_station_ids, runoff_files
        )
        water_supply_utils.cache_water_year(cache_dir, water_year, timeseries)
        logger.info(f"✅ Cached NWRFC water year {water_year}")

    # Configurations and variables are added by warehouse/local/01_setup_local_warehouse.ipynb
    water_supply_utils.load_cached_timeseries(ev, cache_dir)
    logger.info("✅ Completed loading NWRFC water supply data into the warehouse")

    ev.spark.stop()
