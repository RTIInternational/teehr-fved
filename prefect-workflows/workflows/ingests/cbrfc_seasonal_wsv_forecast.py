"""CBRFC seasonal water supply forecast/observation ingestion workflow.

This workflow fetches CBRFC seasonal water supply forecasts and observations
for specified water years and locations, then writes the data to the warehouse.
"""

import logging
from datetime import date
from pathlib import Path
from typing import Optional, Union

import pandas as pd
from prefect import flow, get_run_logger
from teehr.utils.utils import remove_dir_if_exists

from utils.cbrfc_seasonal_utils import (
    get_final_observed_value,
    fetch_seasonal_wsup_forecasts,
)
from utils import water_supply_utils
from workflows.utils.common_utils import (
    initialize_evaluation,
    get_primary_location_ids,
    get_secondary_location_ids,
)

logging.getLogger("teehr").setLevel(logging.INFO)


def _process_water_year(
    location_ids: list[str],
    forecast_ids: set[str],
    observed_ids: set[str],
    water_year: int,
) -> tuple[pd.DataFrame, pd.DataFrame, dict[str, str]]:
    """Fetch one water year and return secondary, primary, and site failures.

    ``location_ids`` are fetched with or without the ``cbrfc-`` prefix; only
    rows for ``forecast_ids`` (secondary) and ``observed_ids`` (primary), as
    prefixed warehouse IDs, are kept. Primary rows include the final observed
    ``_sum`` once the forecast window is complete.
    """
    sim_df, obs_df, failures = fetch_seasonal_wsup_forecasts(
        location_ids=location_ids,
        year=water_year,
        timeout=30,
    )
    sim_df = sim_df[sim_df["location_id"].isin(forecast_ids)]
    obs_df = obs_df[obs_df["location_id"].isin(observed_ids)]

    # Final observed aggregate (_sum) once the forecast window is complete
    final_obs_frames = [
        get_final_observed_value(
            location_obs,
            water_year=water_year,
            variable_name=variable_name,
            location_id=location_id,
        )
        for (location_id, variable_name), location_obs in obs_df.groupby(
            ["location_id", "variable_name"]
        )
    ]
    final_obs_frames = [df for df in final_obs_frames if not df.empty]
    primary_timeseries = pd.concat(
        [obs_df, *final_obs_frames], ignore_index=True
    )
    return sim_df, primary_timeseries, failures


@flow(
    name="ingest-cbrfc-seasonal-wsv-forecasts",
    flow_run_name="ingest-cbrfc-seasonal-wsv-forecasts",
    timeout_seconds=60 * 60,
)
def ingest_cbrfc_seasonal_wsv_forecasts(
    temp_dir_path: Union[str, Path],
    end_WY: Optional[int] = None,
    start_WY: Optional[int] = None,
    location_ids: Optional[list[str]] = None,
    start_spark_cluster: bool = False,
) -> None:
    """Ingest CBRFC seasonal water supply forecasts and observations.

    Fetches whole water years (Oct-Sep), by default the previous and current
    ones, and upserts so revisions are picked up. If any sites fail, successful
    data is loaded before the flow fails with a station/year summary.

    Parameters
    ----------
    temp_dir_path : Union[str, Path]
        Path to temporary directory for Spark operations
    end_WY : Optional[int], default None
        Ending water year. If None, defaults to current water year.
    start_WY : Optional[int], default None
        Starting water year. If None, defaults to end_WY - 1.
    location_ids : Optional[list[str]], default None
        CBRFC location IDs to fetch, with or without the "cbrfc-" prefix
        (e.g. "OAWU1" or "cbrfc-OAWU1"). If None, all CBRFC locations in the
        location tables are fetched.
    start_spark_cluster : bool, default False
        Whether to start a Spark cluster for processing
    """
    logger = get_run_logger()

    # Default end_WY to current water year if not provided
    if end_WY is None:
        end_WY = water_supply_utils.water_year(date.today())
        logger.info(f"end_WY not provided, defaulting to current water year: {end_WY}")

    # Validate parameters
    if not (isinstance(end_WY, int) and 1950 <= end_WY <= 2100):
        raise ValueError(f"Invalid end_WY: {end_WY}")

    if start_WY is None:
        start_WY = end_WY - 1
        logger.info(f"start_WY not provided, defaulting to previous water year: {start_WY}")
    elif not (isinstance(start_WY, int) and 1950 <= start_WY <= 2100):
        raise ValueError(f"Invalid start_WY: {start_WY}")

    if start_WY > end_WY:
        raise ValueError(f"start_WY ({start_WY}) cannot be greater than end_WY ({end_WY})")

    logger.info(f"Processing CBRFC water years {start_WY} to {end_WY}")

    # Initialize warehouse
    ev = initialize_evaluation(
        temp_dir_path=temp_dir_path,
        start_spark_cluster=start_spark_cluster,
        update_configs={"spark.sql.shuffle.partitions": "4"},
    )

    try:
        # Forecasts only for crosswalked locations, observations only for aliased
        # ones, so every row passes the warehouse location checks
        forecast_location_ids = set(get_secondary_location_ids(ev, prefix="cbrfc"))
        observed_location_ids = set(get_primary_location_ids(ev, prefix="cbrfc"))
        all_location_ids = sorted(forecast_location_ids | observed_location_ids)

        if location_ids is not None:
            requested = {
                loc.strip().removeprefix("cbrfc-").upper() for loc in location_ids
            }
            unknown = sorted(requested - set(all_location_ids))
            if unknown:
                logger.warning(
                    f"Ignoring locations not found in the location tables: {unknown}"
                )
            all_location_ids = [loc for loc in all_location_ids if loc in requested]

        if not all_location_ids:
            logger.warning("No CBRFC locations to process. Skipping.")
            return

        logger.info(f"Processing {len(all_location_ids)} CBRFC locations")
        forecast_ids = {f"cbrfc-{loc}" for loc in forecast_location_ids}
        observed_ids = {f"cbrfc-{loc}" for loc in observed_location_ids}

        cache_dir = Path(ev.cache_dir, "fetching", "cbrfc_seasonal_wsv_forecasts")
        remove_dir_if_exists(cache_dir)
        failures_by_year = {}

        # One water year at a time bounds memory for long backfills
        for water_year in range(start_WY, end_WY + 1):
            logger.info(f"--- Processing Water Year {water_year} ---")

            sim_df, primary_timeseries, failures = _process_water_year(
                all_location_ids, forecast_ids, observed_ids, water_year
            )
            if failures:
                failures_by_year[water_year] = failures

            logger.info(
                f"Fetched {len(sim_df)} forecast rows and "
                f"{len(primary_timeseries)} observation rows"
            )

            timeseries = {}
            if not sim_df.empty:
                timeseries["secondary_timeseries"] = sim_df
            if not primary_timeseries.empty:
                timeseries["primary_timeseries"] = primary_timeseries

            if timeseries:
                water_supply_utils.cache_water_year(cache_dir, water_year, timeseries)
                logger.info(f"✅ Cached CBRFC water year {water_year}")
            else:
                logger.warning(f"⚠️  No data to cache for water year {water_year}")

        water_supply_utils.load_cached_timeseries(ev, cache_dir)
        if failures_by_year:
            raise RuntimeError(
                "Some CBRFC locations could not be processed. Successfully "
                f"processed data was loaded; failures by water year: {failures_by_year}"
            )
        logger.info("✅ CBRFC Seasonal Water Supply Forecast Ingestion Complete")
    finally:
        ev.spark.stop()
