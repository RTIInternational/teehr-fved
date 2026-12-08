"""Ingest NRCS AWDB streamflow forecasts and observations (per-water-year caching pattern).

This workflow processes each water year separately and caches results to bound memory:
1. For each water year: fetch all locations' observations and forecasts
2. For each location: normalize remainder forecasts to fixed canonical windows
3. Generate configured seasonal observations independently of forecast availability
4. Preserve raw forecasts and reconstruct normalized forecasts when observations exist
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
from utils.nrcs_utils import (
    FORECAST_CONFIGURATION_NAME,
    OBSERVED_CONFIGURATION_NAME,
    _FORECAST_COLUMNS,
    _OBSERVED_COLUMNS,
)
from utils import water_supply_utils
from workflows.utils.common_utils import (
    get_primary_location_ids,
    get_secondary_location_ids,
    initialize_evaluation,
)

LOCATION_ID_PREFIX = "nrcs"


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
    
    if not obs_df.empty:
        obs_df = obs_df.copy()
        obs_df["reference_time"] = pd.to_datetime(
            obs_df["reference_time"], errors="coerce"
        )
        variable_names = [
            f"volume_{start:02d}{end:02d}_sum"
            for start, end in nrcs_utils.FULL_FORECAST_PERIODS
        ]
        cumsum_variable_names = [
            f"volume_{start:02d}{end:02d}_cumsum"
            for start, end in nrcs_utils.FULL_FORECAST_PERIODS
        ]
        seasonal_obs_df = water_supply_utils.seasonal_volumes(
            monthly_df=obs_df,
            variable_names=variable_names,
            cumsum_variable_names=cumsum_variable_names,
            water_year=water_year,
        )
        if not seasonal_obs_df.empty:
            logger.info(
                f"Generated {len(seasonal_obs_df)} seasonal observations for {location_id}"
            )
            seasonal_obs_df["reference_time"] = pd.Series(
                pd.NaT, index=seasonal_obs_df.index, dtype="datetime64[ns]"
            )
            seasonal_obs_df["configuration_name"] = OBSERVED_CONFIGURATION_NAME
            obs_df = pd.concat([obs_df, seasonal_obs_df], ignore_index=True)
            cumsum_obs_df = seasonal_obs_df[
                seasonal_obs_df["variable_name"].str.endswith("_cumsum")
            ]
        else:
            cumsum_obs_df = pd.DataFrame(
                {
                    "variable_name": pd.Series(dtype="object"),
                    "value_time": pd.Series(dtype="datetime64[ns]"),
                    "value": pd.Series(dtype="float64"),
                }
            )
    else:
        cumsum_obs_df = pd.DataFrame(
            {
                "variable_name": pd.Series(dtype="object"),
                "value_time": pd.Series(dtype="datetime64[ns]"),
                "value": pd.Series(dtype="float64"),
            }
        )

    processed_forecast_df = nrcs_utils._process_location_forecasts(
        location_forecasts_df=forecast_df,
        location_cumsum_df=cumsum_obs_df,
    )
    return obs_df, processed_forecast_df


def _process_water_year(
    observed_location_ids: list[str],
    forecast_location_ids: list[str],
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
    
    observed_locations = set(observed_location_ids)
    forecast_locations = set(forecast_location_ids)
    location_ids = sorted(observed_locations | forecast_locations)

    for idx, location_id in enumerate(location_ids, 1):
        logger.info(f"  Location {idx}/{len(location_ids)}: {location_id}")
        obs_df = (
            nrcs_utils.fetch_nrcs_observations(
                start_date=start_date_str,
                end_date=end_date_str,
                location_ids=location_id,
            )
            if location_id in observed_locations
            else pd.DataFrame(columns=_OBSERVED_COLUMNS)
        )
        forecast_df = (
            nrcs_utils.fetch_nrcs_forecasts(
                start_date=start_date_str,
                end_date=end_date_str,
                location_ids=location_id,
            )
            if location_id in forecast_locations
            else pd.DataFrame(columns=_FORECAST_COLUMNS)
        )
        if obs_df.empty and forecast_df.empty:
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
    nonempty_obs = [frame for frame in all_obs if not frame.empty]
    nonempty_forecasts = [frame for frame in all_forecasts if not frame.empty]
    combined_obs_df = (
        pd.concat(nonempty_obs, ignore_index=True)
        if nonempty_obs
        else pd.DataFrame(columns=_OBSERVED_COLUMNS)
    )
    combined_forecast_df = (
        pd.concat(nonempty_forecasts, ignore_index=True)
        if nonempty_forecasts
        else pd.DataFrame(columns=_FORECAST_COLUMNS)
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
    
    water_years = water_supply_utils.water_year_range(
        date(start_WY - 1, 10, 1) if start_WY is not None else None,
        date(end_WY, 9, 30) if end_WY is not None else None,
    )
    logger.info(f"Processing NRCS water years {water_years[0]}-{water_years[-1]}")

    ev = initialize_evaluation(
        temp_dir_path=temp_dir_path,
        start_spark_cluster=False,
    )
    try:
        forecast_location_ids = get_secondary_location_ids(ev, LOCATION_ID_PREFIX)
        observed_location_ids = get_primary_location_ids(ev, LOCATION_ID_PREFIX)

        if not forecast_location_ids and not observed_location_ids:
            logger.warning("No NRCS stations found in the location tables. Skipping.")
            return

        logger.info(f"NRCS forecast locations: {len(forecast_location_ids)}")
        logger.info(f"NRCS observed locations: {len(observed_location_ids)}")

        cache_dir = Path(ev.cache_dir, "fetching", "nrcs_water_supply")
        remove_dir_if_exists(cache_dir)

        for water_year in water_years:
            obs_df, forecast_df = _process_water_year(
                observed_location_ids,
                forecast_location_ids,
                water_year,
            )
            timeseries = {}
            if not obs_df.empty:
                obs_df["reference_time"] = pd.Series(
                    pd.NaT, index=obs_df.index, dtype="datetime64[ns]"
                )
                obs_df["configuration_name"] = OBSERVED_CONFIGURATION_NAME
                timeseries["primary_timeseries"] = obs_df[_OBSERVED_COLUMNS]

            if not forecast_df.empty:
                forecast_df["configuration_name"] = FORECAST_CONFIGURATION_NAME
                timeseries["secondary_timeseries"] = forecast_df[_FORECAST_COLUMNS]

            water_supply_utils.cache_water_year(cache_dir, water_year, timeseries)
            logger.info(f"✅ Cached NRCS water year {water_year}")

        water_supply_utils.load_cached_timeseries(ev, cache_dir)
        logger.info("✅ Completed loading NRCS data into the warehouse")
    finally:
        ev.spark.stop()


__all__ = ["ingest_nrcs_streamflow_forecasts_observations"]
