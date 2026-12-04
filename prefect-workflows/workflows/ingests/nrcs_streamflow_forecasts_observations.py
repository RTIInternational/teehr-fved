"""Ingest NRCS AWDB streamflow forecasts and observations (per-water-year caching pattern).

This workflow processes each water year separately and caches results to bound memory:
1. For each water year: fetch all locations' observations and forecasts
2. For each location: identify unique full forecast periods
3. Generate cumsum observations (only for period months)
4. Process forecasts with Case C reconstruction logic
5. Cache results per water year (memory freed after each write)
6. Load all cached water years to warehouse at the end
"""

from __future__ import annotations

from datetime import date
from pathlib import Path
from typing import Union

import pandas as pd
from prefect import flow, get_run_logger
from teehr.utils.utils import remove_dir_if_exists

from utils import nrcs_utils
from utils.nrcs_utils import _FORECAST_COLUMNS, _OBSERVED_COLUMNS
from utils import water_supply_utils
from workflows.utils.common_utils import (
    get_primary_location_ids,
    get_secondary_location_ids,
    initialize_evaluation,
    load_to_warehouse,
)

LOCATION_ID_PREFIX = "nrcs"
FORECAST_CONFIGURATION_NAME = "nrcs_adjusted_forecast"
OBSERVED_CONFIGURATION_NAME = "nrcs_adjusted_observed"


def _water_year_to_dates(water_year: int) -> tuple[str, str]:
    """Convert water year number to date range strings.
    
    Water year runs Oct 1 (of WY-1) to Sep 30 (of WY).
    E.g., WY2025 → (2024-10-01, 2025-09-30)
    """
    start_date = date(year=water_year - 1, month=10, day=1)
    end_date = date(year=water_year, month=9, day=30)
    return start_date.isoformat(), end_date.isoformat()


def _process_location(
    location_id: str,
    obs_df: pd.DataFrame,
    forecast_df: pd.DataFrame,
    water_year: int,
) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Process a single location's observations and forecasts.
    
    Returns tuple of (obs_df, forecast_df) where obs_df includes
    raw monthly observations, window totals (when complete), and running totals.
    Window totals stamped at window start; running totals at next month start.
    """
    logger = get_run_logger()
    
    if obs_df.empty or forecast_df.empty:
        logger.warning(f"⚠️ Skipping {location_id}: obs={len(obs_df)}, fcst={len(forecast_df)}")
        return obs_df, forecast_df
    
    # Identify unique full forecast periods for this location
    periods = nrcs_utils._identify_forecast_periods_per_location(forecast_df)
    # Normalize location_id to match format in forecast_df (with "nrcs-" prefix)
    normalized_location_id = location_id if location_id.startswith("nrcs-") else f"nrcs-{location_id}"
    location_periods = periods.get(normalized_location_id, [])
    
    if not location_periods:
        logger.warning(f"⚠️ No forecast periods identified for {location_id}")
        return obs_df, pd.DataFrame(columns=forecast_df.columns) if not forecast_df.empty else forecast_df
    
    logger.info(f"Found periods for {location_id}: {location_periods}")
    
    # Build variable names from periods for seasonal_volumes
    variable_names = [f"volume_{start:02d}{end:02d}_sum" for start, end in location_periods]
    cumsum_variable_names = [f"volume_{start:02d}{end:02d}_cumsum" for start, end in location_periods]
    
    # Generate window and running totals from monthly observations
    seasonal_obs_df = water_supply_utils.seasonal_volumes(
        monthly_df=obs_df,
        variable_names=variable_names,
        cumsum_variable_names=cumsum_variable_names,
        water_year=water_year,
    )
    
    if not seasonal_obs_df.empty:
        logger.info(f"Generated {len(seasonal_obs_df)} seasonal observations for {location_id}")
        obs_df = pd.concat([obs_df, seasonal_obs_df], ignore_index=True)
        cumsum_obs_df = seasonal_obs_df[seasonal_obs_df["variable_name"].str.contains("cumsum")]
    else:
        cumsum_obs_df = pd.DataFrame(columns=obs_df.columns)
    
    # Process forecasts with Case C logic
    processed_forecast_df = nrcs_utils._process_location_forecasts(
        location_forecasts_df=forecast_df,
        location_cumsum_df=cumsum_obs_df,
        periods=location_periods,
        location_id=location_id,
    )
    
    if not processed_forecast_df.empty:
        logger.info(f"Processed {len(processed_forecast_df)} forecasts for {location_id}")
        forecast_df = processed_forecast_df
    else:
        forecast_df = pd.DataFrame(columns=_FORECAST_COLUMNS)
    
    return obs_df, forecast_df


def _process_water_year(
    location_ids: list[str],
    water_year: int,
) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Process all locations for a single water year.
    
    Returns tuple of (obs_df, forecast_df) for this water year.
    One water year at a time bounds memory and request size for long backfills.
    """
    logger = get_run_logger()
    start_date_str, end_date_str = _water_year_to_dates(water_year)
    logger.info(f"Processing water year {water_year}: {start_date_str} to {end_date_str}")
    
    all_obs = []
    all_forecasts = []
    
    for idx, location_id in enumerate(location_ids, 1):
        logger.info(f"  Location {idx}/{len(location_ids)}: {location_id}")
        
        # Fetch data for this location
        obs_df = nrcs_utils.fetch_nrcs_observations(
            start_date=start_date_str,
            end_date=end_date_str,
            location_ids=location_id,
        )
        forecast_df = nrcs_utils.fetch_nrcs_forecasts(
            start_date=start_date_str,
            end_date=end_date_str,
            location_ids=location_id,
        )
        
        if obs_df.empty or forecast_df.empty:
            logger.warning(f"⚠️ Skipping {location_id}: insufficient data")
            continue
        
        logger.info(f"    Fetched {len(obs_df)} obs, {len(forecast_df)} forecasts")
        
        # Process this location
        processed_obs, processed_forecast = _process_location(
            location_id=location_id,
            obs_df=obs_df,
            forecast_df=forecast_df,
            water_year=water_year,
        )
        
        all_obs.append(processed_obs)
        all_forecasts.append(processed_forecast)
    
    # Combine all locations for this water year
    combined_obs_df = (
        pd.concat(all_obs, ignore_index=True) if all_obs else pd.DataFrame()
    )
    combined_forecast_df = (
        pd.concat(all_forecasts, ignore_index=True) if all_forecasts else pd.DataFrame()
    )
    
    logger.info(
        f"Water year {water_year} results: {len(combined_obs_df)} obs, "
        f"{len(combined_forecast_df)} forecasts"
    )
    
    return combined_obs_df, combined_forecast_df


@flow(name="ingest-nrcs-streamflow-forecasts-observations")
def ingest_nrcs_streamflow_forecasts_observations(
    temp_dir_path: Union[str, Path] = "/data/temp-spark",
    start_WY: Union[int, None] = None,
    end_WY: Union[int, None] = None,
) -> None:
    """Main workflow for ingesting NRCS streamflow forecasts and observations.
    
    Fetches whole water years (Oct-Sep), by default from the previous water year
    through the current one, and upserts, so revised forecasts and observations
    are picked up. Use an earlier start_WY to backfill.
    
    One water year at a time bounds memory on long backfills.
    
    Args:
        temp_dir_path: Path to temporary Spark working directory
        start_WY: Start water year number (e.g., 2023). Defaults to previous water year.
        end_WY: End water year number (e.g., 2025). Defaults to current water year.
    """
    logger = get_run_logger()
    logger.info("🚀 RUNNING NRCS WORKFLOW 🚀")
    
    try:
        # Compute default water years if not provided
        if end_WY is None:
            end_WY = water_supply_utils.water_year(pd.Timestamp.now())
        if start_WY is None:
            start_WY = end_WY - 1
        
        water_years = range(start_WY, end_WY + 1)
        logger.info(f"Processing NRCS water years {water_years[0]}-{water_years[-1]}")
        
        # Initialize evaluation
        ev = initialize_evaluation(
            temp_dir_path=temp_dir_path,
            start_spark_cluster=False,
        )
        
        # Forecasts only for crosswalked stations, observations only for aliased ones
        forecast_location_ids = get_secondary_location_ids(ev, LOCATION_ID_PREFIX)
        observed_location_ids = get_primary_location_ids(ev, LOCATION_ID_PREFIX)
        
        if not forecast_location_ids and not observed_location_ids:
            logger.warning("No NRCS stations found in the location tables. Skipping.")
            ev.spark.stop()
            return
        
        logger.info(f"NRCS forecast locations: {len(forecast_location_ids)}")
        logger.info(f"NRCS observed locations: {len(observed_location_ids)}")
        
        # Use intersection (must have both obs and forecasts)
        all_location_ids = sorted(set(observed_location_ids) & set(forecast_location_ids))
        logger.info(f"Processing {len(all_location_ids)} NRCS locations with both obs and forecasts")
        
        # Setup cache directory
        cache_dir = Path(ev.cache_dir, "fetching", "nrcs_water_supply")
        remove_dir_if_exists(cache_dir)
        
        # Process one water year at a time, caching results
        for water_year in water_years:
            obs_df, forecast_df = _process_water_year(all_location_ids, water_year)
            
            # Cache this water year (memory freed after write)
            timeseries = {}
            if not obs_df.empty:
                obs_df["reference_time"] = None
                obs_df["configuration_name"] = OBSERVED_CONFIGURATION_NAME
                timeseries["primary_timeseries"] = obs_df[_OBSERVED_COLUMNS]
            
            if not forecast_df.empty:
                forecast_df["configuration_name"] = FORECAST_CONFIGURATION_NAME
                timeseries["secondary_timeseries"] = forecast_df[_FORECAST_COLUMNS]
            
            water_supply_utils.cache_water_year(cache_dir, water_year, timeseries)
            logger.info(f"✅ Cached NRCS water year {water_year}")
        
        # Load all cached water years to warehouse
        water_supply_utils.load_cached_timeseries(ev, cache_dir)
        logger.info("✅ Completed loading NRCS data into the warehouse")
        
        ev.spark.stop()
    
    except Exception as e:
        logger.error(f"❌ NRCS ingest workflow failed: {e}")
        raise


__all__ = ["ingest_nrcs_streamflow_forecasts_observations"]
