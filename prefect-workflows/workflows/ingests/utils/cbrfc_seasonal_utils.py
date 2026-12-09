"""Utilities for CBRFC seasonal water supply forecast/observation ingestion workflow.

This module provides functions to fetch, parse, and process CBRFC seasonal
water supply forecasts and observations for use in the Prefect workflow.
"""

import logging
import re
from typing import Tuple

import pandas as pd
import requests
from prefect import get_run_logger
from prefect.exceptions import MissingContextError
from teehr.models.pandera_dataframe_schemas import (
    primary_timeseries_schema,
    secondary_timeseries_schema,
)
from utils.water_supply_utils import AF_TO_CUBIC_METERS, window_months
from workflows.utils.time_utils import local_time_to_utc

logger = logging.getLogger(__name__)


def _get_logger():
    """Prefect run logger when inside a flow run, else the module logger."""
    try:
        return get_run_logger()
    except MissingContextError:
        return logger


# CBRFC API Configuration
CBRFC_SEASONAL_WSUP_URL = "https://www.cbrfc.noaa.gov/wsup/graph/esptxt.py"
SIM_OFFICIAL_CONFIGURATION_NAME = "cbrfc_unregulated_official_forecast"
SIM_ESP_CONFIGURATION_NAME = "cbrfc_unregulated_esp_forecast"
OBS_CONFIGURATION_NAME = "cbrfc_unregulated_observed"
SEASONAL_WSUP_UNIT_NAME = "m^3"
KAF_TO_CUBIC_METERS = 1000 * AF_TO_CUBIC_METERS
OBS_RAW_KEY = "Obs"

# Ensemble member to configuration mapping
MEMBER_CONFIGURATION_MAP = {
    "crx": SIM_OFFICIAL_CONFIGURATION_NAME,
    "c30": SIM_OFFICIAL_CONFIGURATION_NAME,
    "cmp": SIM_OFFICIAL_CONFIGURATION_NAME,
    "c70": SIM_OFFICIAL_CONFIGURATION_NAME,
    "crn": SIM_OFFICIAL_CONFIGURATION_NAME,
    "max": SIM_ESP_CONFIGURATION_NAME,
    "p10": SIM_ESP_CONFIGURATION_NAME,
    "p30": SIM_ESP_CONFIGURATION_NAME,
    "p50": SIM_ESP_CONFIGURATION_NAME,
    "p70": SIM_ESP_CONFIGURATION_NAME,
    "p90": SIM_ESP_CONFIGURATION_NAME,
    "min": SIM_ESP_CONFIGURATION_NAME,
}

# Schema column management
sim_cols_raw = list(secondary_timeseries_schema(type="pandas").columns.keys())
obs_cols_raw = list(primary_timeseries_schema(type="pandas").columns.keys())
cols_to_remove = ["created_at", "updated_at"]
SIM_SCHEMA_COLUMNS = [x for x in sim_cols_raw if x not in cols_to_remove]
OBS_SCHEMA_COLUMNS = [x for x in obs_cols_raw if x not in cols_to_remove]

# Forecast period to variable name mapping
# Key: (start_month_name, end_month_name)
# Value: dict with forecast and observed variable names
SEASONAL_PERIODS = {
    ("april", "july"): {
        "forecast": "volume_0407_sum",
        "observed": "volume_0407_cumsum",
    },
}

# Variable name to description mapping (forecast and observed cumsum)
CBRFC_SEASONAL_VARIABLE_MAPPING: dict[str, str] = {
    # Forecast variables
    "volume_0407_sum": "Seasonal summed water supply volume (Apr-Jul)",
    # Observed cumsum variables (new naming convention)
    "volume_0407_cumsum": "Cumulative water supply volume (Apr-Jul)",
}


# ============================================================================
# CBRFC Data Fetching & Parsing
# ============================================================================


def _normalize_cbrfc_lid(site_id: str) -> str:
    """Normalize a location ID like 'cbrfc-OAWU1' to the CBRFC LID 'OAWU1'."""
    if not isinstance(site_id, str) or not site_id.strip():
        raise ValueError("site_id must be a non-empty string")
    return site_id.strip().removeprefix("cbrfc-").upper()


def _build_seasonal_wsup_url(site_id: str, year: int) -> str:
    """Build a CBRFC seasonal water supply forecast CSV URL."""
    lid = _normalize_cbrfc_lid(site_id)
    return f"{CBRFC_SEASONAL_WSUP_URL}?id={lid}&year={int(year)}&db=&csv=1"


def _is_parseable_number(value: str) -> bool:
    """Return True when a raw CSV field can be interpreted as a number."""
    try:
        float(value)
    except (TypeError, ValueError):
        return False
    return True


def _seasonal_variable_from_header(lines: list[str]) -> str:
    """Determine the aggregate variable from the CBRFC forecast headline."""
    forecast_header = next(
        (line for line in lines if "Runoff Forecast" in line),
        None,
    )
    if forecast_header is None:
        raise ValueError("Could not find CBRFC seasonal forecast headline")

    period_match = re.search(
        r"\b([A-Za-z]+)\s*-\s*([A-Za-z]+)\b",
        forecast_header,
    )
    if period_match is None:
        raise ValueError(
            f"Could not determine aggregation period from headline: {forecast_header}"
        )

    period = tuple(part.lower() for part in period_match.groups())
    try:
        variable_name = SEASONAL_PERIODS[period]["forecast"]
    except KeyError as exc:
        raise ValueError(
            f"Unsupported CBRFC seasonal aggregation period: "
            f"{period_match.group(0)}"
        ) from exc

    return variable_name


def _parse_seasonal_wsup_csv_text(
    csv_text: str,
) -> Tuple[pd.DataFrame, str]:
    """Parse CBRFC seasonal forecast CSV text and identify its aggregate variable.

    Parameters
    ----------
    csv_text : str
        Raw CSV text from CBRFC API response

    Returns
    -------
    Tuple[pd.DataFrame, str]
        Tuple of (forecast_dataframe, variable_name)
    """
    lines = [line.strip() for line in csv_text.splitlines()]
    variable_name = _seasonal_variable_from_header(lines)

    header_index = next(
        (
            index
            for index, line in enumerate(lines)
            if line.startswith("Run Date,")
        ),
        None,
    )
    if header_index is None:
        raise ValueError("Could not find CBRFC seasonal forecast CSV header")

    columns = lines[header_index].split(",")
    records = []

    for line in lines[header_index + 1:]:
        line = line.removesuffix("</pre>").strip()
        if not line:
            continue

        parts = [None if part in {"", "None"} else part for part in line.split(",")]
        if not parts or pd.isna(pd.to_datetime(parts[0], errors="coerce")):
            continue

        if len(parts) < len(columns):
            missing_count = len(columns) - len(parts)
            last_value = parts[-1]
            if (
                last_value == "0"
                and not any(part is not None for part in parts[1:-1])
            ):
                # CBRFC encodes no-data days as a truncated row ending in zero.
                parts = parts[:-1] + ([None] * (missing_count + 1))
            elif last_value is not None and _is_parseable_number(last_value):
                parts = parts[:-1] + ([None] * missing_count) + [last_value]
            else:
                parts = parts + ([None] * missing_count)

        if len(parts) != len(columns):
            raise ValueError(
                f"Expected {len(columns)} columns but found {len(parts)} "
                f"in row: {line}"
            )

        records.append(parts)

    return pd.DataFrame(records, columns=columns), variable_name


def _extract_forecast_timeseries(
    forecast_df: pd.DataFrame,
    timestamp_column: str = "Run Date",
) -> dict[str, pd.DataFrame]:
    """Extract forecast ensemble member timeseries from raw CBRFC data.

    Extracts all columns except Run Date and Obs, converts values from KAF to cubic meters,
    and returns only rows where the forecast value is present (not null).

    Parameters
    ----------
    forecast_df : pd.DataFrame
        Raw forecast dataframe from CSV
    timestamp_column : str, default "Run Date"
        Name of the timestamp column

    Returns
    -------
    dict[str, pd.DataFrame]
        Dictionary mapping forecast column name to DataFrame with columns:
        {timestamp_column, column_name}
    """
    if timestamp_column not in forecast_df.columns:
        raise ValueError(
            f"Expected timestamp column '{timestamp_column}' in forecast data"
        )

    clean_df = forecast_df.copy()
    clean_df[timestamp_column] = pd.to_datetime(
        clean_df[timestamp_column],
        errors="coerce",
    )
    clean_df = clean_df.dropna(subset=[timestamp_column])

    timeseries = {}
    for column in clean_df.columns.drop(timestamp_column):
        if column == OBS_RAW_KEY:
            continue

        series_df = clean_df[[timestamp_column, column]].copy()
        series_df[column] = (
            pd.to_numeric(series_df[column], errors="coerce")
            * KAF_TO_CUBIC_METERS
        ).round(3)

        series_df = series_df.dropna(subset=[column]).reset_index(drop=True)

        if not series_df.empty:
            timeseries[column] = series_df

    return timeseries


def _extract_observed_timeseries(
    forecast_df: pd.DataFrame,
    timestamp_column: str = "Run Date",
) -> pd.DataFrame:
    """Extract observation timeseries from raw CBRFC data.

    Extracts the "Obs" column with daily cumulative volume values,
    converts from KAF to cubic meters, and keeps non-null daily observations.

    Parameters
    ----------
    forecast_df : pd.DataFrame
        Raw forecast dataframe from CSV
    timestamp_column : str, default "Run Date"
        Name of the timestamp column

    Returns
    -------
    pd.DataFrame
        DataFrame with columns: {timestamp_column, "Obs"}
        Contains only rows where Obs is present (including the Aug 1 total).
    """
    if timestamp_column not in forecast_df.columns:
        raise ValueError(
            f"Expected timestamp column '{timestamp_column}' in forecast data"
        )
    if OBS_RAW_KEY not in forecast_df.columns:
        return pd.DataFrame(columns=[timestamp_column, OBS_RAW_KEY])

    obs_df = forecast_df[[timestamp_column, OBS_RAW_KEY]].copy()
    obs_df[timestamp_column] = pd.to_datetime(
        obs_df[timestamp_column],
        errors="coerce",
    )
    obs_df = obs_df.dropna(subset=[timestamp_column])

    # Convert observed values from KAF to cubic meters
    obs_df[OBS_RAW_KEY] = (
        pd.to_numeric(obs_df[OBS_RAW_KEY], errors="coerce")
        * KAF_TO_CUBIC_METERS
    ).round(3)

    # Keep only rows where observation exists
    obs_df = obs_df.dropna(subset=[OBS_RAW_KEY]).reset_index(drop=True)

    _get_logger().debug(f"Extracted observation data: {len(obs_df)} daily values")
    if not obs_df.empty:
        _get_logger().debug(
            f"  Observation date range: {obs_df[timestamp_column].min().date()} "
            f"to {obs_df[timestamp_column].max().date()}"
        )

    return obs_df


def _format_forecast_data(
    forecast_timeseries: dict[str, pd.DataFrame],
    location_id: str,
    variable_name: str,
    value_time: pd.Timestamp,
    timestamp_column: str = "Run Date",
) -> pd.DataFrame:
    """Format forecast ensemble member timeseries to ingest schema.

    Parameters
    ----------
    forecast_timeseries : dict[str, pd.DataFrame]
        Dictionary mapping ensemble member name to timeseries DataFrame
    location_id : str
        Location ID for this data
    variable_name : str
        Variable name for this data (forecast, e.g., "volume_0407_sum")
    value_time : pd.Timestamp
        Value time for forecasts (forecast period start date, Apr 1)
    timestamp_column : str, default "Run Date"
        Name of the timestamp column

    Returns
    -------
    pd.DataFrame
        Formatted dataframe matching secondary_timeseries schema
    """
    frames = []

    for member_name, timeseries_df in forecast_timeseries.items():

        if timeseries_df.empty:
            continue

        if timestamp_column not in timeseries_df.columns:
            raise ValueError(
                f"Expected timestamp column '{timestamp_column}' in {member_name} timeseries"
            )
        if member_name not in timeseries_df.columns:
            raise ValueError(
                f"Expected value column '{member_name}' in {member_name} timeseries"
            )

        # Validate member is in known configuration map
        if member_name not in MEMBER_CONFIGURATION_MAP:
            raise ValueError(
                f"Unknown ensemble member '{member_name}'. "
                f"Valid members: {sorted(MEMBER_CONFIGURATION_MAP)}"
            )

        # Convert timestamps from local time (America/Denver) to UTC
        reference_time_utc = local_time_to_utc(
            pd.to_datetime(timeseries_df[timestamp_column]),
            "America/Denver",
        )

        # All forecast rows use the same value_time (forecast period start)
        value_time_utc = local_time_to_utc(
            pd.Series(pd.Timestamp(value_time), index=timeseries_df.index),
            "America/Denver",
        )

        formatted = pd.DataFrame(
            {
                "reference_time": reference_time_utc,
                "value_time": value_time_utc,
                "value": pd.to_numeric(
                    timeseries_df[member_name],
                    errors="raise",
                ).astype(float),
                "variable_name": variable_name,
                "configuration_name": MEMBER_CONFIGURATION_MAP[member_name],
                "unit_name": SEASONAL_WSUP_UNIT_NAME,
                "location_id": f"cbrfc-{_normalize_cbrfc_lid(location_id)}",
                "member": member_name,
            }
        )
        frames.append(formatted[SIM_SCHEMA_COLUMNS])

    if not frames:
        return pd.DataFrame(columns=SIM_SCHEMA_COLUMNS)

    return pd.concat(frames, ignore_index=True)


def _format_observed_data(
    obs_df: pd.DataFrame,
    location_id: str,
    variable_name: str,
    timestamp_column: str = "Run Date",
) -> pd.DataFrame:
    """Format observation timeseries to ingest schema.

    Preserves daily timestamps from observations with reference_time=NaT.

    Parameters
    ----------
    obs_df : pd.DataFrame
        Observation dataframe with columns: {timestamp_column, "Obs"}
    location_id : str
        Location ID for this data
    variable_name : str
        Variable name for this data (observed cumsum, e.g., "volume_0407_cumsum")
    timestamp_column : str, default "Run Date"
        Name of the timestamp column

    Returns
    -------
    pd.DataFrame
        Formatted dataframe matching primary_timeseries schema
    """
    if obs_df.empty:
        return pd.DataFrame(columns=OBS_SCHEMA_COLUMNS)

    if timestamp_column not in obs_df.columns:
        raise ValueError(
            f"Expected timestamp column '{timestamp_column}' in observation data"
        )
    if OBS_RAW_KEY not in obs_df.columns:
        raise ValueError(
            f"Expected value column '{OBS_RAW_KEY}' in observation data"
        )

    # Convert value_time from local time (America/Denver) to UTC
    # Each observation has its own daily timestamp from the CSV
    value_time_utc = local_time_to_utc(
        pd.to_datetime(obs_df[timestamp_column]),
        "America/Denver",
    )

    formatted = pd.DataFrame(
        {
            "reference_time": pd.NaT,
            "value_time": value_time_utc,
            "value": pd.to_numeric(
                obs_df[OBS_RAW_KEY],
                errors="raise",
            ).astype(float),
            "variable_name": variable_name,
            "configuration_name": OBS_CONFIGURATION_NAME,
            "unit_name": SEASONAL_WSUP_UNIT_NAME,
            "location_id": f"cbrfc-{_normalize_cbrfc_lid(location_id)}",
        }
    )

    _get_logger().debug(
        f"Formatted observation data for {location_id}: "
        f"{len(formatted)} rows, date range "
        f"{formatted['value_time'].min().date()} to {formatted['value_time'].max().date()}"
    )

    return formatted[OBS_SCHEMA_COLUMNS]


def _process_seasonal_wsup_site_data(
    location_id: str,
    forecast_df: pd.DataFrame,
    forecast_variable_name: str,
    observed_variable_name: str,
    value_time: pd.Timestamp,
) -> dict[str, pd.DataFrame]:
    """Process raw seasonal forecast data for one location into sim and obs DataFrames.

    Parameters
    ----------
    location_id : str
        Location ID
    forecast_df : pd.DataFrame
        Raw parsed forecast DataFrame from CSV
    forecast_variable_name : str
        Variable name for forecasts (e.g., "volume_0407_sum")
    observed_variable_name : str
        Variable name for observations (e.g., "volume_0407_cumsum")
    value_time : pd.Timestamp
        Value time for forecasts (forecast period start, Apr 1)

    Returns
    -------
    dict[str, pd.DataFrame]
        Dictionary with 'sim' and 'obs' dataframes
    """
    # Extract forecast ensemble members and observations separately
    forecast_timeseries = _extract_forecast_timeseries(forecast_df)
    obs_df_raw = _extract_observed_timeseries(forecast_df)

    ordered_obs = obs_df_raw.sort_values("Run Date")
    suspicious_zeros = ordered_obs[
        ordered_obs[OBS_RAW_KEY].eq(0)
        & ordered_obs[OBS_RAW_KEY].gt(0).cummax()
    ]
    if not suspicious_zeros.empty:
        _get_logger().warning(
            f"CBRFC {location_id}: {len(suspicious_zeros)} zero cumulative "
            "observations after a positive value "
            f"({suspicious_zeros['Run Date'].min().date()} through "
            f"{suspicious_zeros['Run Date'].max().date()}); "
            "preserving published values."
        )

    # Format to schema with correct variable names
    sim_df = _format_forecast_data(
        forecast_timeseries,
        location_id,
        forecast_variable_name,
        value_time,
    )
    obs_df = _format_observed_data(
        obs_df_raw,
        location_id,
        observed_variable_name,
    )

    _get_logger().debug(
        f"Processed location {location_id}: "
        f"{len(sim_df)} forecast rows, {len(obs_df)} observation rows"
    )

    return {"sim": sim_df, "obs": obs_df}


def _fetch_seasonal_wsup_timeseries(
    site_id: str,
    year: int,
    timeout: int = 30,
) -> Tuple[pd.DataFrame, str]:
    """Fetch a CBRFC seasonal forecast page and parse to raw DataFrame.

    Parameters
    ----------
    site_id : str
        Location ID (e.g., 'cbrfc-OAWU1')
    year : int
        Water year to fetch
    timeout : int, default 30
        Request timeout in seconds

    Returns
    -------
    Tuple[pd.DataFrame, str]
        Tuple of (raw_forecast_df, variable_name)
    """
    url = _build_seasonal_wsup_url(site_id, year)

    try:
        response = requests.get(url, timeout=timeout)
        response.raise_for_status()
    except requests.exceptions.RequestException as exc:
        raise RuntimeError(
            f"Could not fetch CBRFC seasonal forecast from {url}: {exc}"
        ) from exc

    try:
        forecast_df, variable_name = _parse_seasonal_wsup_csv_text(response.text)
    except ValueError as exc:
        raise ValueError(
            f"Could not parse CBRFC seasonal forecast CSV from {url}: {exc}"
        ) from exc

    return forecast_df, variable_name


def _fetch_seasonal_wsup_site_results(
    location_ids: list[str],
    year: int,
    timeout: int = 30,
) -> tuple[dict[str, dict[str, pd.DataFrame]], dict[str, str]]:
    """Fetch and process seasonal water supply data for multiple locations.

    Parameters
    ----------
    location_ids : list[str]
        List of location IDs to fetch
    year : int
        Water year to fetch
    timeout : int, default 30
        Request timeout in seconds

    Returns
    -------
    tuple[dict[str, dict[str, pd.DataFrame]], dict[str, str]]
        Successful site results and failures keyed by location_id.
        Failed locations are logged and skipped without discarding other
        sites. Valid, empty responses are not failures.
    """
    results = {}
    failed = {}

    for location_id in location_ids:
        try:
            forecast_df, forecast_variable_name = _fetch_seasonal_wsup_timeseries(
                location_id,
                year,
                timeout=timeout,
            )

            # Determine the observed variable name and value_time from the forecast variable
            period_config = next(
                config
                for config in SEASONAL_PERIODS.values()
                if config["forecast"] == forecast_variable_name
            )
            observed_variable_name = period_config["observed"]
            value_time = window_months(forecast_variable_name, int(year))[0]

            # Process the raw data into sim and obs dataframes
            results[location_id] = _process_seasonal_wsup_site_data(
                location_id,
                forecast_df,
                forecast_variable_name,
                observed_variable_name,
                value_time,
            )
        except (RuntimeError, ValueError) as exc:
            _get_logger().warning(
                f"Skipping {location_id} for water year {year}: {exc}"
            )
            failed[location_id] = str(exc)

    return results, failed


# ============================================================================
# Variable Renaming & Final Observed Timeseries
# ============================================================================


def get_final_observed_value(
    obs_df: pd.DataFrame,
    water_year: int,
    variable_name: str,
    location_id: str,
) -> pd.DataFrame:
    """Get final observed aggregate value when the forecast window is complete.

    CBRFC's daily Obs value is the cumulative volume through the previous day,
    so the window total is the observation on the day after the window ends
    (e.g., Aug 1 for Apr-Jul forecasts). A single-row dataframe is created
    only when that observation exists.

    The resulting row has:
    - value_time = forecast period start (Apr 1)
    - variable_name = "_sum" (renamed from "_cumsum")
    - reference_time = NaT
    - value = cumulative sum on the day after the window ends

    Parameters
    ----------
    obs_df : pd.DataFrame
        Observation dataframe with value_time column (daily _cumsum observations)
        formatted to schema
    water_year : int
        Ending year of the water year containing the forecast window.
    variable_name : str
        Variable name in _cumsum format (from daily observations)
    location_id : str
        Location ID

    Returns
    -------
    pd.DataFrame
        Single-row dataframe with final observed aggregate, or empty dataframe
        if the forecast window is not yet complete
    """
    if obs_df.empty:
        _get_logger().debug(f"No observations for {location_id}, skipping final value")
        return pd.DataFrame(columns=OBS_SCHEMA_COLUMNS)

    if "value_time" not in obs_df.columns:
        raise ValueError("obs_df must have value_time column")

    months = window_months(variable_name, water_year)

    # CBRFC's Obs on a date is the volume through the previous day, so the
    # window total is the row stamped the day after the window ends
    window_total_date = (months[-1] + pd.offsets.MonthBegin(1)).date()
    obs_dates = pd.to_datetime(obs_df["value_time"]).dt.date
    window_total = obs_df[obs_dates == window_total_date].dropna(subset=["value"])
    if window_total.empty:
        _get_logger().debug(
            f"Window incomplete for {location_id}: "
            f"no observation on {window_total_date}"
        )
        return pd.DataFrame(columns=OBS_SCHEMA_COLUMNS)
    last_value = window_total.sort_values("value_time")["value"].iloc[-1]

    # Rename variable from _cumsum to _sum
    variable_name_sum = (
        variable_name.replace("_cumsum", "_sum")
        if variable_name.endswith("_cumsum")
        else variable_name
    )

    _get_logger().debug(
        f"Creating final obs for {location_id}: "
        f"last cumsum value {last_value}, {variable_name} → {variable_name_sum}"
    )

    # Same value_time as the forecasts: period start, local midnight as UTC
    forecast_value_time = local_time_to_utc(
        pd.Series([months[0]]),
        "America/Denver",
    ).iloc[0]

    # Create single-row DataFrame with final observed aggregate
    final_obs_df = pd.DataFrame(
        [
            {
                "reference_time": pd.NaT,
                "value_time": forecast_value_time,
                "value": last_value,
                "variable_name": variable_name_sum,
                "configuration_name": OBS_CONFIGURATION_NAME,
                "unit_name": SEASONAL_WSUP_UNIT_NAME,
                "location_id": f"cbrfc-{_normalize_cbrfc_lid(location_id)}",
            }
        ]
    )

    return final_obs_df[OBS_SCHEMA_COLUMNS]


def _filter_unmapped_variables(
    df: pd.DataFrame,
    *,
    variable_mapping: dict[str, str],
) -> pd.DataFrame:
    """Filter dataframe to only include variables in the mapping and warn about filtered data.

    Parameters
    ----------
    df : pd.DataFrame
        DataFrame with a 'variable_name' column
    variable_mapping : dict[str, str]
        Mapping of valid variable names to their descriptions

    Returns
    -------
    pd.DataFrame
        DataFrame with only variables present in variable_mapping
    """
    if df.empty:
        return df

    unmapped_vars = set(df["variable_name"].unique()) - set(variable_mapping.keys())
    if unmapped_vars:
        _get_logger().warning(
            f"The following variables were not found in CBRFC_SEASONAL_VARIABLE_MAPPING "
            f"and will be filtered out: {sorted(unmapped_vars)}"
        )
        df = df[df["variable_name"].isin(variable_mapping.keys())].reset_index(
            drop=True
        )

    return df


def _combine_seasonal_wsup_results(
    seasonal_results: dict[str, dict[str, pd.DataFrame]],
) -> Tuple[pd.DataFrame, pd.DataFrame]:
    """Combine site-keyed results into simulated and observed DataFrames.

    Parameters
    ----------
    seasonal_results : dict[str, dict[str, pd.DataFrame]]
        Dictionary mapping location_id to {'sim': sim_df, 'obs': obs_df}

    Returns
    -------
    Tuple[pd.DataFrame, pd.DataFrame]
        Tuple of (sim_df, obs_df) combined across all locations
    """
    sim_frames = []
    obs_frames = []

    for location_id, site_results in seasonal_results.items():
        if "sim" not in site_results or "obs" not in site_results:
            raise ValueError(
                f"Expected 'sim' and 'obs' results for location '{location_id}'"
            )

        sim_frames.append(site_results["sim"])
        obs_frames.append(site_results["obs"])

    sim_df = (
        pd.concat(sim_frames, ignore_index=True)
        if sim_frames
        else pd.DataFrame(columns=SIM_SCHEMA_COLUMNS)
    )
    obs_df = (
        pd.concat(obs_frames, ignore_index=True)
        if obs_frames
        else pd.DataFrame(columns=OBS_SCHEMA_COLUMNS)
    )

    sim_df = sim_df[SIM_SCHEMA_COLUMNS]
    obs_df = obs_df[OBS_SCHEMA_COLUMNS]

    # Filter to only include mapped variables
    sim_df = _filter_unmapped_variables(
        sim_df, variable_mapping=CBRFC_SEASONAL_VARIABLE_MAPPING
    )
    obs_df = _filter_unmapped_variables(
        obs_df, variable_mapping=CBRFC_SEASONAL_VARIABLE_MAPPING
    )

    return sim_df, obs_df


# ============================================================================
# Public API Functions
# ============================================================================


def fetch_seasonal_wsup_forecasts(
    location_ids: list[str],
    year: int,
    timeout: int = 30,
) -> tuple[pd.DataFrame, pd.DataFrame, dict[str, str]]:
    """Fetch CBRFC seasonal forecasts as simulated and observed DataFrames.

    Data is filtered to only include variables defined in CBRFC_SEASONAL_VARIABLE_MAPPING.
    A warning is issued for any variables that are filtered out.

    Parameters
    ----------
    location_ids : list[str]
        List of location IDs to fetch (e.g., ['cbrfc-OAWU1', 'cbrfc-GRNU1'])
    year : int
        Water year to fetch
    timeout : int, default 30
        Request timeout in seconds

    Returns
    -------
    tuple[pd.DataFrame, pd.DataFrame, dict[str, str]]
        Forecasts, observations, and failures keyed by location_id. Callers
        must report failures after persisting any successfully processed data.
    """
    seasonal_results, failures = _fetch_seasonal_wsup_site_results(
        location_ids,
        year,
        timeout=timeout,
    )
    sim_df, obs_df = _combine_seasonal_wsup_results(seasonal_results)
    return sim_df, obs_df, failures


__all__ = [
    "fetch_seasonal_wsup_forecasts",
    "get_final_observed_value",
    "CBRFC_SEASONAL_VARIABLE_MAPPING",
    "SEASONAL_PERIODS",
]
