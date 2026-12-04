"""CBRFC seasonal water supply forecast/observation ingestion workflow.

This workflow fetches CBRFC seasonal water supply forecasts and observations
for specified water years and locations, then writes the data to the warehouse.
"""

import logging
from datetime import date, datetime
from pathlib import Path
from typing import Optional, Union

import pandas as pd
from prefect import flow, get_run_logger
from teehr.utils.utils import remove_dir_if_exists

from utils import cbrfc_seasonal_utils
from utils.cbrfc_seasonal_utils import (
    create_final_observed_timeseries,
    fetch_seasonal_wsup_forecasts,
)
from utils import water_supply_utils
from workflows.utils.common_utils import (
    initialize_evaluation,
    get_primary_location_ids,
    get_secondary_location_ids,
)

logging.getLogger("teehr").setLevel(logging.INFO)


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

    Fetches whole water years (Oct-Sep), by default from the current water year,
    and upserts, so revised forecasts and observations are picked up.

    Parameters
    ----------
    temp_dir_path : Union[str, Path]
        Path to temporary directory for Spark operations
    end_WY : Optional[int], default None
        Ending water year. If None, defaults to current water year.
    start_WY : Optional[int], default None
        Starting water year. If None, only end_WY is used.
    location_ids : Optional[list[str]], default None
        List of specific location IDs to fetch. If None, all CBRFC locations
        are fetched.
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
        start_WY = end_WY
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

    # Get location IDs (use common_utils pattern)
    forecast_location_ids = get_secondary_location_ids(ev, prefix="cbrfc")
    observed_location_ids = get_primary_location_ids(ev, prefix="cbrfc")
    all_location_ids = sorted(set(forecast_location_ids) | set(observed_location_ids))
    
    if not all_location_ids:
        logger.warning("No CBRFC locations found in the location tables. Skipping.")
        ev.spark.stop()
        return
    
    if location_ids is None:
        location_ids = all_location_ids
    
    logger.info(f"Processing {len(location_ids)} CBRFC locations")

    # Setup cache directory (following CDEC/CNRFC pattern)
    cache_dir = Path(ev.cache_dir, "fetching", "cbrfc_seasonal_wsv_forecasts")
    remove_dir_if_exists(cache_dir)

    # Process each water year (one at a time, cache immediately)
    for water_year in range(start_WY, end_WY + 1):
        logger.info(f"\n--- Processing Water Year {water_year} ---")

        # Fetch data for this water year
        try:
            sim_df, obs_df = fetch_seasonal_wsup_forecasts(
                location_ids=location_ids,
                year=water_year,
                timeout=30,
            )
            logger.info(
                f"Fetched {len(sim_df)} forecast rows and {len(obs_df)} observation rows"
            )
        except Exception as e:
            logger.error(f"Error fetching CBRFC data for WY {water_year}: {e}")
            raise

        # Create final observed row for each location (following CDEC pattern)
        forecast_period_start_date_obj = datetime(water_year, 4, 1)
        final_obs_frames = []
        
        if not obs_df.empty:
            for location_id in obs_df["location_id"].unique():
                location_obs = obs_df[obs_df["location_id"] == location_id].copy()
                # Get variable_name from observations (all rows should have same variable_name)
                variable_name = location_obs["variable_name"].iloc[0]
                final_obs = create_final_observed_timeseries(
                    location_obs,
                    forecast_period_start_date=forecast_period_start_date_obj,
                    variable_name=variable_name,
                    location_id=location_id,
                )
                if not final_obs.empty:
                    final_obs_frames.append(final_obs)

            # Combine observations with final observed rows
            if final_obs_frames:
                final_obs_df = pd.concat(final_obs_frames, ignore_index=True)
                primary_timeseries = pd.concat([obs_df, final_obs_df], ignore_index=True)
            else:
                primary_timeseries = obs_df
        else:
            primary_timeseries = obs_df

        # Cache this water year (following CDEC/CNRFC pattern)
        # Only create dict keys if data exists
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

    # Load all cached water years to warehouse (following CDEC/CNRFC pattern)
    water_supply_utils.load_cached_timeseries(ev, cache_dir)
    logger.info("✅ Loaded all cached water years to warehouse")

    # Cleanup
    ev.spark.stop()
    logger.info("✅ CBRFC Seasonal Water Supply Forecast Ingestion Complete")
