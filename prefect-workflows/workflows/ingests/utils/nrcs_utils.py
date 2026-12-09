"""Fetching and formatting utilities for NRCS AWDB data in Prefect workflows.

Includes client accessor and response wrappers for the NRCS AWDB REST API.
API docs: https://wcc.sc.egov.usda.gov/awdbRestApi/swagger-ui/index.html#/
"""

from __future__ import annotations

import warnings
from collections.abc import Sequence
from datetime import datetime
from typing import Any

import pandas as pd

from teehr.models.pandera_dataframe_schemas import primary_timeseries_schema
from teehr.models.pandera_dataframe_schemas import secondary_timeseries_schema

from . import nrcs_api_accessor
from . import water_supply_utils
from .nrcs_api_accessor import _DataResponse, _ForecastResponse
from .water_supply_utils import AF_TO_CUBIC_METERS


# =============================================================================
# NRCS Data Formatting and Utilities
# =============================================================================

FORECAST_CONFIGURATION_NAME = "nrcs_adjusted_forecast"
OBSERVED_CONFIGURATION_NAME = "nrcs_adjusted_observed"

KAF_TO_CUBIC_METERS = 1000 * AF_TO_CUBIC_METERS

UNIT_CODE_TO_CONVERSION_MAPPING: dict[str, float] = {
    "kac_ft": KAF_TO_CUBIC_METERS,
    "ac_ft": AF_TO_CUBIC_METERS,
}

CONFIG_TO_ELEMENT_MAPPING: dict[str, list[str]] = {
    FORECAST_CONFIGURATION_NAME: ["SRVO"],
    OBSERVED_CONFIGURATION_NAME: ["SRVO"],
}

ELEMENT_TO_VARIABLE_MAPPING: dict[str, dict[str, Any]] = {
    "SRVO": {
        "parameter": "volume",
        "statistic": "sum",
        "conversion": [KAF_TO_CUBIC_METERS, AF_TO_CUBIC_METERS],
        "target_unit": "m^3",
    },
}

NRCS_VARIABLE_MAPPING: dict[str, str] = {
    # Full forecast products. Start months are distinct products, not variants.
    "volume_0207_sum": "Seasonal summed water supply volume (Feb-Jul)",
    "volume_0209_sum": "Seasonal summed water supply volume (Feb-Sep)",
    "volume_0307_sum": "Seasonal summed water supply volume (Mar-Jul)",
    "volume_0309_sum": "Seasonal summed water supply volume (Mar-Sep)",
    "volume_0406_sum": "Seasonal summed water supply volume (Apr-Jun)",
    "volume_0407_sum": "Seasonal summed water supply volume (Apr-Jul)",
    "volume_0409_sum": "Seasonal summed water supply volume (Apr-Sep)",
    "volume_monthly_sum": "Monthly summed water supply volume",
    # Raw remainder forecasts retained for traceability.
    "volume_0506_sum": "NRCS remainder forecast (May-Jun)",
    "volume_0507_sum": "NRCS remainder forecast (May-Jul)",
    "volume_0509_sum": "NRCS remainder forecast (May-Sep)",
    "volume_0607_sum": "NRCS remainder forecast (Jun-Jul)",
    "volume_0609_sum": "NRCS remainder forecast (Jun-Sep)",
    "volume_0709_sum": "NRCS remainder forecast (Jul-Sep)",
    # Cumulative sum observations (computed from monthly data)
    # Cumulative observations generated for supported full forecast products.
    "volume_0207_cumsum": "Cumulative water supply volume (Feb-Jul) at each month end",
    "volume_0209_cumsum": "Cumulative water supply volume (Feb-Sep) at each month end",
    "volume_0307_cumsum": "Cumulative water supply volume (Mar-Jul) at each month end",
    "volume_0309_cumsum": "Cumulative water supply volume (Mar-Sep) at each month end",
    "volume_0406_cumsum": "Cumulative water supply volume (Apr-Jun) at each month end",
    "volume_0407_cumsum": "Cumulative water supply volume (Apr-Jul) at each month end",
    "volume_0409_cumsum": "Cumulative water supply volume (Apr-Sep) at each month end",
}

# Internal mapping for handling truncated forecast variants during reconstruction
# Maps truncated periods to their full period equivalents
# E.g., 0507 (May-Jul) is a truncated variant of 0407 (Apr-Jul)
FULL_FORECAST_PERIODS: tuple[tuple[int, int], ...] = (
    (2, 7),
    (2, 9),
    (3, 7),
    (3, 9),
    (4, 6),
    (4, 7),
    (4, 9),
)

TRUNCATED_TO_FULL_PERIOD_MAP: dict[tuple[int, int], tuple[int, int]] = {
    (5, 6): (4, 6),  # May-Jun → Apr-Jun
    (5, 7): (4, 7),  # May-Jul → Apr-Jul
    (5, 9): (4, 9),  # May-Sep → Apr-Sep
    (6, 7): (4, 7),  # Jun-Jul → Apr-Jul
    (6, 9): (4, 9),  # Jun-Sep → Apr-Sep
    (7, 9): (4, 9),  # Jul-Sep → Apr-Sep
}

sim_cols_raw = list(secondary_timeseries_schema(type="pandas").columns.keys())
obs_cols_raw = list(primary_timeseries_schema(type="pandas").columns.keys())
cols_to_remove = ["created_at", "updated_at"]

_OBSERVED_COLUMNS = [x for x in obs_cols_raw if x not in cols_to_remove]
_FORECAST_COLUMNS = [x for x in sim_cols_raw if x not in cols_to_remove]


def _configuration_for_element_code(
    element_code: str | None,
    *,
    configuration_name: str,
) -> str | None:
    """Resolve an element within the requested forecast or observation workflow."""
    if element_code in CONFIG_TO_ELEMENT_MAPPING.get(configuration_name, []):
        return configuration_name
    return None


def _conversion_for_unit_code(
    element_code: str | None,
    unit_code: str | None,
) -> float | None:
    """Select an element's permitted conversion using the response unit code."""
    if element_code is None:
        return None
    
    variable_config = ELEMENT_TO_VARIABLE_MAPPING.get(element_code)
    if variable_config is None:
        return None
    
    allowed_conversions = variable_config.get("conversion")

    if allowed_conversions is None:
        return None

    if unit_code == variable_config["target_unit"]:
        return None

    conversion = UNIT_CODE_TO_CONVERSION_MAPPING.get(unit_code)
    if conversion is None:
        raise ValueError(
            f"No conversion configured for elementCode {element_code!r} "
            f"with unitCode {unit_code!r}."
        )

    if conversion not in allowed_conversions:
        raise ValueError(
            f"Conversion for unitCode {unit_code!r} is not permitted "
            f"for elementCode {element_code!r}."
        )

    return conversion


def _apply_unit_conversions(df: pd.DataFrame) -> pd.DataFrame:
    """Convert values in place using each row's element and source unit."""
    combinations = df[["_element_code", "unit_name"]].drop_duplicates()

    for element_code, source_unit in combinations.itertuples(
        index=False, name=None
    ):
        conversion = _conversion_for_unit_code(element_code, source_unit)
        if conversion is None:
            continue

        mask = df["_element_code"].eq(element_code) & df["unit_name"].eq(source_unit)
        df.loc[mask, "value"] = df.loc[mask, "value"] * conversion
        df.loc[mask, "unit_name"] = ELEMENT_TO_VARIABLE_MAPPING[element_code][
            "target_unit"
        ]

    return df


def _parse_forecast_period(
    forecast_period: Sequence[str] | None,
) -> tuple[datetime, datetime]:
    """Validate and parse an MM-DD forecast-period pair."""
    if (
        not isinstance(forecast_period, Sequence)
        or isinstance(forecast_period, (str, bytes))
        or len(forecast_period) != 2
    ):
        raise ValueError(
            "forecastPeriod must be a two-item sequence of MM-DD strings."
        )

    try:
        start = datetime.strptime(f"{forecast_period[0]}-2000", "%m-%d-%Y")
        end = datetime.strptime(f"{forecast_period[1]}-2000", "%m-%d-%Y")
    except (TypeError, ValueError) as error:
        raise ValueError(
            f"Invalid forecastPeriod: {forecast_period!r}; "
            "expected two MM-DD strings."
        ) from error

    if start.month == end.month and end.day < start.day:
        raise ValueError(
            f"forecastPeriod end precedes its start: {forecast_period!r}"
        )

    return start, end


def _forecast_period_metadata(
    element_code: str,
    forecast_period: Sequence[str] | None,
    water_year: int,
) -> tuple[str, pd.Timestamp]:
    """Build a forecast variable name and timestamp from one record's period."""
    start, end = _parse_forecast_period(forecast_period)

    start_month = f"{start.month:02d}"
    end_month = f"{end.month:02d}"

    variable_config = ELEMENT_TO_VARIABLE_MAPPING[element_code]
    variable_name = (
        f"{variable_config['parameter']}_"
        f"{start_month}{end_month}_"
        f"{variable_config['statistic']}"
    )

    start_year = water_year - (1 if start.month >= 10 else 0)
    try:
        value_time = pd.Timestamp(
            year=start_year,
            month=start.month,
            day=start.day,
        )
    except ValueError as error:
        raise ValueError(
            f"forecastPeriod start {forecast_period[0]!r} "
            f"is invalid for year {start_year}."
        ) from error

    return variable_name, value_time


def _publication_date_as_utc(publication_date: Any) -> pd.Timestamp:
    """Represent the API publication calendar date at midnight UTC."""
    parsed_date = pd.to_datetime(publication_date, errors="coerce")
    if pd.isna(parsed_date):
        return pd.NaT
    return pd.Timestamp(parsed_date.date(), tz="UTC")


def _latest_forecast_revisions(
    forecast_items: Sequence[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Keep the latest issue per element, publication date, and exact period.

    Called separately for each station. Valid issue dates outrank missing dates.
    Equal issue dates, or two missing issue dates, retain the last API record.
    
    Publication dates are calendar dates normalized to midnight UTC. NRCS
    ``publicationDate`` is treated as a date label, not a local-time instant.
    
    Parameters
    ----------
    forecast_items : Sequence[dict[str, Any]]
        List of forecast items from API response
    """
    latest_items: dict[
        tuple[str | None, pd.Timestamp, tuple[int, int, int, int]],
        tuple[Any, dict[str, Any]],
    ] = {}

    for item in forecast_items:
        publication_time = _publication_date_as_utc(item.get("publicationDate"))
        
        if pd.isna(publication_time):
            continue

        start, end = _parse_forecast_period(item.get("forecastPeriod"))
        period_key = (start.month, start.day, end.month, end.day)
        key = (item.get("elementCode"), publication_time, period_key)

        issue_time = pd.to_datetime(
            item.get("issueDate"), errors="coerce", utc=True
        )
        existing = latest_items.get(key)

        if (
            existing is None
            or pd.isna(existing[0])
            or (pd.notna(issue_time) and issue_time >= existing[0])
        ):
            latest_items[key] = (issue_time, item)

    return [item for _, item in latest_items.values()]



def _format_rows(
    rows: list[dict[str, Any]],
    *,
    include_member: bool,
) -> pd.DataFrame:
    """Build the output schema and normalize timestamps, values, and units."""
    columns = _FORECAST_COLUMNS if include_member else _OBSERVED_COLUMNS
    df = pd.DataFrame(rows, columns=columns + ["_element_code"])

    df["reference_time"] = (
        pd.to_datetime(df["reference_time"], errors="coerce", utc=True).dt.tz_convert(
            None
        )
    )

    df["value_time"] = (
        pd.to_datetime(df["value_time"], errors="coerce", utc=True).dt.tz_convert(None)
    )

    df["value"] = pd.to_numeric(df["value"], errors="coerce").astype(float)

    if not df.empty:
        df = _apply_unit_conversions(df)

    return df[columns].reset_index(drop=True)


def _trim_date_window(
    df: pd.DataFrame,
    *,
    time_column: str,
    start_date: str | None,
    end_date: str | None,
) -> pd.DataFrame:
    """Trim timestamps to the requested window, including date-only end days."""
    if start_date is not None:
        df = df.loc[df[time_column] >= pd.Timestamp(start_date)]

    if end_date is not None:
        end_time = pd.Timestamp(end_date)
        if end_time == end_time.floor("D") and len(str(end_date).strip()) <= 10:
            df = df.loc[df[time_column].dt.floor("D") <= end_time]
        else:
            df = df.loc[df[time_column] <= end_time]

    return df.reset_index(drop=True)


def _forecasts_to_dataframe(
    forecast_response: list[dict[str, Any]] | _ForecastResponse,
    *,
    begin_publication_date: str | None = None,
    end_publication_date: str | None = None,
) -> pd.DataFrame:
    """Format forecast records with publication calendar dates at midnight UTC."""
    configuration_name = FORECAST_CONFIGURATION_NAME

    if begin_publication_date is None:
        begin_publication_date = getattr(
            forecast_response, "begin_publication_date", None
        )
    if end_publication_date is None:
        end_publication_date = getattr(
            forecast_response, "end_publication_date", None
        )

    rows: list[dict[str, Any]] = []

    for station_payload in forecast_response or []:
        station_triplet = station_payload.get("stationTriplet")
        location_id = f"nrcs-{station_triplet}" if station_triplet else None

        mapped_items = [
            item
            for item in station_payload.get("data") or []
            if (
                _configuration_for_element_code(
                    item.get("elementCode"),
                    configuration_name=configuration_name,
                )
                is not None
                and item.get("elementCode") in ELEMENT_TO_VARIABLE_MAPPING
            )
        ]

        for item in _latest_forecast_revisions(mapped_items):
            element_code = item["elementCode"]
            publication_time = _publication_date_as_utc(
                item.get("publicationDate")
            )
            if pd.isna(publication_time):
                continue

            variable_name, value_time = _forecast_period_metadata(
                element_code,
                item.get("forecastPeriod"),
                water_supply_utils.water_year(publication_time),
            )

            row_base = {
                "reference_time": publication_time,
                "value_time": value_time,
                "variable_name": variable_name,
                "configuration_name": configuration_name,
                "unit_name": item.get("unitCode"),
                "location_id": location_id,
                "_element_code": element_code,
            }

            for member, value in (item.get("forecastValues") or {}).items():
                rows.append(
                    {
                        **row_base,
                        "member": str(member),
                        "value": value,
                    }
                )

    df = _format_rows(rows, include_member=True)
    return _trim_date_window(
        df,
        time_column="reference_time",
        start_date=begin_publication_date,
        end_date=end_publication_date,
    )



def _observed_to_dataframe(
    observed_response: list[dict[str, Any]] | _DataResponse,
) -> pd.DataFrame:
    """Format monthly SRVO observations independently of forecast data."""
    configuration_name = OBSERVED_CONFIGURATION_NAME
    rows: list[dict[str, Any]] = []

    for station_payload in observed_response or []:
        station_triplet = station_payload.get("stationTriplet")
        location_id = f"nrcs-{station_triplet}" if station_triplet else None

        for data_item in station_payload.get("data") or []:
            station_element = data_item.get("stationElement") or {}
            element_code = station_element.get("elementCode")

            if (
                _configuration_for_element_code(
                    element_code,
                    configuration_name=configuration_name,
                )
                is None
                or element_code not in ELEMENT_TO_VARIABLE_MAPPING
            ):
                continue

            if data_item.get("error"):
                raise ValueError(
                    f"Observation API error for {location_id!r}, "
                    f"elementCode {element_code!r}: {data_item['error']}"
                )

            if station_element.get("durationName") != "MONTHLY":
                raise ValueError(
                    "Observation formatting currently supports MONTHLY data only; "
                    f"received {station_element.get('durationName')!r} "
                    f"for {location_id!r}, elementCode {element_code!r}."
                )

            for observation in data_item.get("values") or []:
                if pd.isna(observation.get("value")):
                    continue
                try:
                    value_time = pd.Timestamp(
                        year=observation["year"],
                        month=observation["month"],
                        day=1,
                    )
                except (KeyError, TypeError, ValueError) as error:
                    raise ValueError(
                        f"Invalid monthly observation date for {location_id!r}: "
                        f"year={observation.get('year')!r}, "
                        f"month={observation.get('month')!r}."
                    ) from error

                rows.append(
                    {
                        "reference_time": pd.NaT,
                        "value_time": value_time,
                        "value": observation.get("value"),
                        "variable_name": "volume_monthly_sum",
                        "configuration_name": configuration_name,
                        "unit_name": station_element.get("storedUnitCode"),
                        "location_id": location_id,
                        "_element_code": element_code,
                    }
                )

    return _format_rows(rows, include_member=False)


def _validate_fetch_inputs(
    start_date: str,
    end_date: str,
    location_ids: str | list[str],
) -> list[str]:
    """Validate and normalize input parameters for fetch operations."""
    for name, value in (("start_date", start_date), ("end_date", end_date)):
        if not isinstance(value, str):
            raise ValueError(f"{name} must be a YYYY-MM-DD string.")

        try:
            parsed_date = datetime.strptime(value, "%Y-%m-%d")
        except ValueError as error:
            raise ValueError(f"{name} must be a valid YYYY-MM-DD date.") from error

        if parsed_date.strftime("%Y-%m-%d") != value:
            raise ValueError(f"{name} must use the exact YYYY-MM-DD format.")

    if start_date > end_date:
        raise ValueError("start_date must not be later than end_date.")

    if isinstance(location_ids, str):
        location_ids = [location_ids]
    if not isinstance(location_ids, list):
        raise TypeError("location_ids must be a string or list of strings.")

    normalized_ids: list[str] = []
    for location_id in location_ids:
        if not isinstance(location_id, str):
            raise TypeError("Each location_id must be a string.")

        station_triplet = nrcs_api_accessor._normalize_station_triplet(location_id)
        parts = station_triplet.split(":")
        if (
            len(parts) != 3
            or not all(part.strip() for part in parts)
            or any(character in station_triplet for character in (",", "*"))
        ):
            raise ValueError(f"Invalid NRCS location_id: {location_id!r}.")

        normalized_id = f"nrcs-{station_triplet}"
        if normalized_id not in normalized_ids:
            normalized_ids.append(normalized_id)

    return normalized_ids


def _combine_location_frames(
    frames: list[pd.DataFrame],
    *,
    include_member: bool,
) -> pd.DataFrame:
    """Combine DataFrames from multiple locations into a single DataFrame."""
    columns = _FORECAST_COLUMNS if include_member else _OBSERVED_COLUMNS
    nonempty_frames = [frame for frame in frames if not frame.empty]

    if nonempty_frames:
        return pd.concat(nonempty_frames, ignore_index=True)[columns]

    return _format_rows([], include_member=include_member)


def _filter_unmapped_variables(
    df: pd.DataFrame,
    *,
    variable_mapping: dict[str, str],
) -> pd.DataFrame:
    """Filter dataframe to only include variables in the mapping.

    Issues a warning for any variables that are filtered out.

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
        warnings.warn(
            f"The following variables were not found in NRCS_VARIABLE_MAPPING "
            f"and will be filtered out: {sorted(unmapped_vars)}",
            UserWarning,
            stacklevel=3,
        )
        df = df[df["variable_name"].isin(variable_mapping.keys())].reset_index(
            drop=True
        )

    return df


# =============================================================================
# Public API Functions
# =============================================================================


def fetch_nrcs_forecasts(
    start_date: str,
    end_date: str,
    location_ids: str | list[str],
) -> pd.DataFrame:
    """Fetch SRVO forecasts within an inclusive publication-date window.

    Each record supplies its own forecast period. Values are converted to m^3.
    Distinct periods sharing a publication date remain separate.

    Data is filtered to only include variables defined in NRCS_VARIABLE_MAPPING.
    A warning is issued for any variables that are filtered out.

    Parameters
    ----------
    start_date : str
        Start of publication-date window (YYYY-MM-DD format)
    end_date : str
        End of publication-date window (YYYY-MM-DD format)
    location_ids : str | list[str]
        One or more NRCS location IDs (station triplets, with or without 'nrcs-' prefix)

    Returns
    -------
    pd.DataFrame
        Secondary timeseries with forecasts, unit-converted to m^3
    """
    normalized_ids = _validate_fetch_inputs(start_date, end_date, location_ids)
    frames: list[pd.DataFrame] = []

    for location_id in normalized_ids:
        response = nrcs_api_accessor._get_forecasts(
            station_triplets=location_id,
            element_codes=CONFIG_TO_ELEMENT_MAPPING[FORECAST_CONFIGURATION_NAME],
            begin_publication_date=start_date,
            end_publication_date=end_date,
        )
        frames.append(_forecasts_to_dataframe(response))

    df = _combine_location_frames(frames, include_member=True)
    return _filter_unmapped_variables(df, variable_mapping=NRCS_VARIABLE_MAPPING)


def fetch_nrcs_observations(
    start_date: str,
    end_date: str,
    location_ids: str | list[str],
) -> pd.DataFrame:
    """Fetch monthly SRVO observations within an inclusive value-time window.

    reference_time is NaT; value_time is the observation month start.
    No forecast requests, seasonal aggregation, or seasonal filtering occur.

    Data is filtered to only include variables defined in NRCS_VARIABLE_MAPPING.
    A warning is issued for any variables that are filtered out.

    Parameters
    ----------
    start_date : str
        Start of value-time window (YYYY-MM-DD format)
    end_date : str
        End of value-time window (YYYY-MM-DD format)
    location_ids : str | list[str]
        One or more NRCS location IDs (station triplets, with or without 'nrcs-' prefix)

    Returns
    -------
    pd.DataFrame
        Primary timeseries with observations, unit-converted to m^3
    """
    normalized_ids = _validate_fetch_inputs(start_date, end_date, location_ids)
    frames: list[pd.DataFrame] = []

    for location_id in normalized_ids:
        response = nrcs_api_accessor._get_data(
            station_triplets=location_id,
            elements=CONFIG_TO_ELEMENT_MAPPING[OBSERVED_CONFIGURATION_NAME],
            duration="MONTHLY",
            begin_date=start_date,
            end_date=end_date,
        )
        frame = _observed_to_dataframe(response)
        frames.append(
            _trim_date_window(
                frame,
                time_column="value_time",
                start_date=start_date,
                end_date=end_date,
            )
        )

    df = _combine_location_frames(frames, include_member=False)
    return _filter_unmapped_variables(df, variable_mapping=NRCS_VARIABLE_MAPPING)


# =============================================================================
# Per-Location Sequential Processing Functions
# =============================================================================


def _process_location_forecasts(
    location_forecasts_df: pd.DataFrame,
    location_cumsum_df: pd.DataFrame,
) -> pd.DataFrame:
    """Retain raw forecasts and add reconstructed canonical-window forecasts.

    A remainder forecast (e.g. May-Jul) gains the observed volume from its
    canonical window's start through the month before the remainder starts,
    which is the running total stamped at the remainder's own start month.
    Forecasts published before that month, or without that running total,
    are not reconstructed.
    """
    if location_forecasts_df.empty:
        return pd.DataFrame(columns=_FORECAST_COLUMNS)

    cumsum_df = location_cumsum_df.copy()
    if not cumsum_df.empty:
        cumsum_df["value_time"] = pd.to_datetime(cumsum_df["value_time"], errors="coerce")

    native_keys = set()
    for _, row in location_forecasts_df.iterrows():
        match = water_supply_utils.WINDOW_VARIABLE_PATTERN.match(
            str(row["variable_name"])
        )
        if match is None:
            continue
        period = (int(match.group(1)), int(match.group(2)))
        if period in FULL_FORECAST_PERIODS:
            native_keys.add(
                (
                    row["reference_time"],
                    f"volume_{period[0]:02d}{period[1]:02d}_sum",
                    row["member"],
                )
            )

    reconstructed_rows: list[dict[str, Any]] = []
    for _, row in location_forecasts_df.iterrows():
        variable_name = row["variable_name"]
        if not isinstance(variable_name, str):
            continue
        match = water_supply_utils.WINDOW_VARIABLE_PATTERN.match(variable_name)
        if match is None:
            continue
        source_period = (int(match.group(1)), int(match.group(2)))
        target_period = TRUNCATED_TO_FULL_PERIOD_MAP.get(source_period)
        if target_period is None:
            continue

        target_name = f"volume_{target_period[0]:02d}{target_period[1]:02d}_sum"
        output_key = (row["reference_time"], target_name, row["member"])
        if output_key in native_keys:
            continue

        reference_time = pd.to_datetime(row["reference_time"], errors="coerce")
        source_start = pd.Timestamp(
            year=row["value_time"].year, month=row["value_time"].month, day=1
        )
        if pd.isna(reference_time) or reference_time < source_start or cumsum_df.empty:
            continue

        cumsum_name = f"volume_{target_period[0]:02d}{target_period[1]:02d}_cumsum"
        observed_to_date = cumsum_df.loc[
            cumsum_df["variable_name"].eq(cumsum_name)
            & cumsum_df["value_time"].eq(source_start)
            & cumsum_df["value"].notna(),
            "value",
        ]
        if observed_to_date.empty or pd.isna(row["value"]):
            continue

        target_year = water_supply_utils.water_year(source_start)
        target_value_time = water_supply_utils.window_months(
            target_name, target_year
        )[0]
        reconstructed = row.copy()
        reconstructed["variable_name"] = target_name
        reconstructed["value_time"] = target_value_time
        reconstructed["value"] = observed_to_date.iloc[0] + row["value"]
        reconstructed_row = reconstructed.to_dict()
        reconstructed_row["_source_start_month"] = source_period[0]
        reconstructed_rows.append(reconstructed_row)

    raw_rows = location_forecasts_df[_FORECAST_COLUMNS]
    if not reconstructed_rows:
        return raw_rows.reset_index(drop=True)

    reconstructed_df = pd.DataFrame(reconstructed_rows)
    # If multiple remainder products map to one warehouse key, keep the one
    # whose start is closest to the canonical window's start.
    key_columns = [
        "location_id",
        "reference_time",
        "value_time",
        "variable_name",
        "member",
    ]
    reconstructed_df = (
        reconstructed_df.sort_values("_source_start_month")
        .drop_duplicates(key_columns, keep="first")
        .drop(columns="_source_start_month")
    )
    return pd.concat([raw_rows, reconstructed_df], ignore_index=True)


__all__ = ["fetch_nrcs_forecasts", "fetch_nrcs_observations", "NRCS_VARIABLE_MAPPING"]
