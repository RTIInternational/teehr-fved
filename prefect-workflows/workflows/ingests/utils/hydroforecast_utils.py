"""HydroForecast (Upstream Tech) API client and response parsing.

Nothing here depends on Prefect or Spark: the flows fetch with
``HydroForecastClient``, turn responses into TEEHR-shaped dataframes with the
parsers below, and handle caching and loading themselves.

API notes (v2 timeseries routes, checked December 2026):

- Requests are ``POST {"queries": [...]}``; responses are ``{"data": [...]}``,
  one entry per query.
- Cloudflare in front of the API rejects Python's default urllib user agent
  (403, error 1010), so every request sends ``USER_AGENT``.
- The rate limit is 120 requests per minute.
- ``issueTimeAfterDate`` and ``issueTimeEndDate`` are both exclusive.
- Each forecast has an ``initializationTime`` (stored as ``reference_time``)
  and an ``issueTime`` 10-18 hours later. The first valid time is the
  initialization time.
- Timestamps carry the site's local UTC offset. Daily values are stamped at
  the start of their day.
"""
import threading
import time
from collections.abc import Iterator
from dataclasses import dataclass
from datetime import datetime, timedelta
from pathlib import Path

import pandas as pd
import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

API_ROOT = "https://api.hydroforecast.com/api/v2/timeseries"
USER_AGENT = "teehr-fved-ingest"
UNIT_SYSTEM = "Metric"
EXPECTED_UNIT = "m³/s"
UNIT_NAME = "m^3/s"

LOCATION_PREFIX = "hf"
SITE_ID_PREFIX = "bureau-of-reclamation-"

FORECAST_SOURCE = "hydroforecast-short-term"
FORECAST_CONFIGURATION = "hydroforecast_short_term"
RAW_CONFIGURATION = "hydroforecast_observations_raw"
CLEAN_CONFIGURATION = "hydroforecast_observations_clean"

HOURLY_VARIABLE = "streamflow_hourly_inst"
DAILY_VARIABLE = "streamflow_daily_mean"

# API column -> TEEHR member
FORECAST_MEMBERS = {
    f"discharge_{member}": member
    for member in (
        "q0.01", "q0.025", "q0.05", "q0.1", "q0.25", "q0.5",
        "q0.75", "q0.9", "q0.95", "q0.975", "q0.99", "mean",
    )
}

REFERENCE_CSV = Path(__file__).with_name("hf_api_reference.csv")
# How the reference spreadsheet marks "nothing here"
_MISSING_MARKERS = {"", "n/a", "na", "none", "—", "-"}

REQUEST_TIMEOUT_SECONDS = (10, 120)
MIN_REQUEST_INTERVAL_SECONDS = 0.5  # 120 requests per minute


class InsufficientDataError(ValueError):
    """Too few values to tell whether a series is hourly or daily."""


class HydroForecastAPIError(Exception):
    """The API answered with an error status."""

    def __init__(self, status_code: int, message: str, query: dict):
        self.status_code = status_code
        self.message = message
        self.query = query
        super().__init__(f"HTTP {status_code}: {message} (query: {query})")


# --------------------------------------------------------------------------
# Location IDs and the observation reference CSV
# --------------------------------------------------------------------------

def site_id_from_source_id(source_id: str) -> str:
    """API siteId for a TEEHR source ID (the location ID without ``hf-``).

    ``millerton_lake`` -> ``bureau-of-reclamation-millerton-lake``
    """
    return SITE_ID_PREFIX + source_id.replace("_", "-")


def location_id_from_site_id(site_id: str) -> str:
    """TEEHR location ID for an API siteId.

    ``bureau-of-reclamation-millerton-lake`` -> ``hf-millerton_lake``
    """
    if not site_id.startswith(SITE_ID_PREFIX):
        raise ValueError(
            f"HydroForecast site ID {site_id!r} does not start with "
            f"{SITE_ID_PREFIX!r}."
        )
    name = site_id[len(SITE_ID_PREFIX):].replace("-", "_")
    return f"{LOCATION_PREFIX}-{name}"


@dataclass(frozen=True)
class ObservationSource:
    """Where to read a site's observations from.

    ``source`` is None for sites the API has no observations for. Either
    column is None when the site has no such series.
    """

    source: str | None
    raw_column: str | None
    clean_column: str | None


def _clean_cell(value) -> str | None:
    if pd.isna(value):
        return None
    text = str(value).strip()
    return None if text.lower() in _MISSING_MARKERS else text


def load_observation_sources(
    path: Path = REFERENCE_CSV,
) -> dict[str, ObservationSource]:
    """Observation source and columns for each site in the reference CSV.

    Rows without a ``hydroforecast_site_id`` (sites that are not set up yet)
    are ignored.

    Returns
    -------
    dict[str, ObservationSource]
        Keyed by API siteId.
    """
    df = pd.read_csv(path, dtype=str, encoding="utf-8-sig")
    sources = {}
    for _, row in df.iterrows():
        site_id = _clean_cell(row.get("hydroforecast_site_id"))
        if site_id is None or not site_id.startswith(SITE_ID_PREFIX):
            continue
        if site_id in sources:
            raise ValueError(f"{path.name} lists {site_id} more than once.")
        entry = ObservationSource(
            source=_clean_cell(row.get("api_observation_source")),
            raw_column=_clean_cell(row.get("api_column_raw")),
            clean_column=_clean_cell(row.get("api_column_cleaned")),
        )
        if entry.source is not None and entry.raw_column is None and entry.clean_column is None:
            raise ValueError(
                f"{path.name}: {site_id} names source {entry.source!r} "
                "but no raw or cleaned column."
            )
        sources[site_id] = entry
    return sources


# --------------------------------------------------------------------------
# Client
# --------------------------------------------------------------------------

def _iso(dt: datetime) -> str:
    """ISO string with an explicit UTC offset; naive datetimes are UTC."""
    ts = pd.Timestamp(dt)
    ts = ts.tz_localize("UTC") if ts.tz is None else ts.tz_convert("UTC")
    return ts.isoformat()


def iter_windows(
    start: datetime,
    end: datetime,
    step: timedelta,
) -> Iterator[tuple[datetime, datetime]]:
    """Consecutive ``(window_start, window_end)`` pairs covering start to end."""
    window_start = start
    while window_start < end:
        window_end = min(window_start + step, end)
        yield window_start, window_end
        window_start = window_end


class HydroForecastClient:
    """Rate-limited client for the HydroForecast timeseries API.

    Safe to share between threads: requests are spaced at least
    ``min_interval`` seconds apart across all of them.
    """

    def __init__(
        self,
        api_key: str,
        api_root: str = API_ROOT,
        min_interval: float = MIN_REQUEST_INTERVAL_SECONDS,
        max_retries: int = 5,
        session: requests.Session | None = None,
    ):
        self.api_root = api_root.rstrip("/")
        self.min_interval = min_interval
        self._lock = threading.Lock()
        self._last_request = 0.0

        self.session = session or requests.Session()
        self.session.headers.update({
            "Authorization": api_key,
            "User-Agent": USER_AGENT,
        })
        # The POSTs are reads, so retrying them is safe.
        retry = Retry(
            total=max_retries,
            backoff_factor=2,
            status_forcelist=(429, 500, 502, 503, 504),
            allowed_methods=frozenset({"POST"}),
            respect_retry_after_header=True,
            raise_on_status=False,
        )
        self.session.mount("https://", HTTPAdapter(max_retries=retry))

    def _wait_turn(self) -> None:
        with self._lock:
            wait = self.min_interval - (time.monotonic() - self._last_request)
            if wait > 0:
                time.sleep(wait)
            self._last_request = time.monotonic()

    def query(self, route: str, query: dict) -> dict:
        """Run one query against a timeseries route and return its result."""
        self._wait_turn()
        response = self.session.post(
            f"{self.api_root}/{route}",
            json={"queries": [query]},
            timeout=REQUEST_TIMEOUT_SECONDS,
        )
        if response.status_code != 200:
            try:
                message = response.json().get("error", response.text)
            except ValueError:
                message = response.text
            raise HydroForecastAPIError(response.status_code, message[:500], query)
        return response.json()["data"][0]

    def fetch_forecasts(
        self,
        site_id: str,
        issued_after: datetime,
        issued_before: datetime,
        source: str = FORECAST_SOURCE,
        chunk: timedelta = timedelta(days=7),
    ) -> list[dict]:
        """Every forecast issued strictly between the two times.

        Long windows are split into ``chunk``-sized requests.
        """
        forecasts = []
        for window_start, window_end in iter_windows(issued_after, issued_before, chunk):
            result = self.query("forecasts", {
                "siteId": site_id,
                "source": source,
                "unitSystem": UNIT_SYSTEM,
                "columns": list(FORECAST_MEMBERS),
                "issueTimeAfterDate": _iso(window_start),
                "issueTimeEndDate": _iso(window_end),
            })
            _check_units(result, list(FORECAST_MEMBERS), site_id)
            forecasts.extend(result["forecasts"])
        return forecasts

    def fetch_observations(
        self,
        site_id: str,
        source: str,
        columns: list[str],
        start: datetime,
        end: datetime,
        chunk: timedelta = timedelta(days=180),
    ) -> list[dict]:
        """Observation results covering start to end, one per request.

        Long windows are split into ``chunk``-sized requests.
        """
        results = []
        for window_start, window_end in iter_windows(start, end, chunk):
            result = self.query("observations", {
                "siteId": site_id,
                "source": source,
                "unitSystem": UNIT_SYSTEM,
                "startDate": _iso(window_start),
                "endDate": _iso(window_end),
            })
            _check_units(result, columns, site_id)
            results.append(result)
        return results


def _check_units(result: dict, columns: list[str], site_id: str) -> None:
    variables = result.get("variables") or {}
    for column in columns:
        unit = (variables.get(column) or {}).get("unit")
        if unit is not None and unit != EXPECTED_UNIT:
            raise ValueError(
                f"{site_id} {column} is in {unit!r}, expected {EXPECTED_UNIT!r}."
            )


# --------------------------------------------------------------------------
# Parsing
# --------------------------------------------------------------------------

def to_naive_utc_index(timestamps: list[str]) -> pd.DatetimeIndex:
    """Offset-carrying ISO timestamps as tz-naive UTC."""
    return pd.to_datetime(timestamps, utc=True).tz_localize(None)


def infer_variable_name(value_times: pd.DatetimeIndex) -> str:
    """Hourly or daily streamflow variable, from the smallest time step.

    The smallest step tolerates gaps in sparse series. Daily values sit at
    local midnight, so across a DST change they are 23 or 25 hours apart.

    Raises
    ------
    InsufficientDataError
        If there are fewer than two distinct times.
    """
    steps = pd.Series(value_times).drop_duplicates().sort_values().diff().dropna()
    if steps.empty:
        raise InsufficientDataError(
            "Need at least two distinct times to infer a time step."
        )
    hours = steps.min().total_seconds() / 3600
    if hours == 1:
        return HOURLY_VARIABLE
    if hours >= 23:
        return DAILY_VARIABLE
    raise ValueError(f"Unexpected time step of {hours:g} hours.")


def forecasts_to_dataframe(
    forecasts: list[dict],
    location_id: str,
    configuration_name: str = FORECAST_CONFIGURATION,
) -> pd.DataFrame:
    """Secondary timeseries rows for a site's forecasts.

    ``reference_time`` is the initialization time, which falls on a 00, 06,
    12 or 18Z cycle like NWM's, and lead times count from it. Forecasts are
    issued 10-18 hours after initialization; every valid time is kept,
    including those before the issue time. Missing values are dropped.
    """
    frames = []
    for forecast in forecasts:
        reference_time = to_naive_utc_index([forecast["initializationTime"]])[0]
        value_times = to_naive_utc_index(forecast["validTimes"])
        variable_name = infer_variable_name(value_times)
        for column, member in FORECAST_MEMBERS.items():
            values = forecast["data"].get(column)
            if values is None:
                raise ValueError(
                    f"{location_id} forecast issued {forecast['issueTime']} "
                    f"has no {column} column."
                )
            frames.append(pd.DataFrame({
                "reference_time": reference_time,
                "value_time": value_times,
                "value": pd.Series(values, dtype="float64").to_numpy(),
                "variable_name": variable_name,
                "configuration_name": configuration_name,
                "unit_name": UNIT_NAME,
                "location_id": location_id,
                "member": member,
            }))
    if not frames:
        return _empty_secondary()
    df = pd.concat(frames, ignore_index=True)
    return df.dropna(subset=["value"]).reset_index(drop=True)


def observations_to_dataframe(
    results: list[dict],
    location_id: str,
    column: str,
    configuration_name: str,
) -> pd.DataFrame:
    """Primary timeseries rows for one observation column.

    Missing values are dropped. Sources can mix hourly and daily rows in one
    grid, so the time step is inferred from the times that have values.

    Raises
    ------
    InsufficientDataError
        If only one time has a value, so its time step is unknown.
    """
    times, values = [], []
    for result in results:
        if column not in result["data"]:
            raise ValueError(
                f"{location_id} observations have no {column!r} column; "
                f"got {sorted(result['data'])}."
            )
        times.extend(result["timestamps"])
        values.extend(result["data"][column])

    df = pd.DataFrame({
        "value_time": to_naive_utc_index(times) if times else pd.DatetimeIndex([]),
        "value": pd.Series(values, dtype="float64"),
    }).dropna(subset=["value"])
    df = df.drop_duplicates(subset="value_time", keep="last")
    if df.empty:
        return _empty_primary()

    df["variable_name"] = infer_variable_name(pd.DatetimeIndex(df["value_time"]))
    df["configuration_name"] = configuration_name
    df["unit_name"] = UNIT_NAME
    df["location_id"] = location_id
    return df.sort_values("value_time").reset_index(drop=True)


def _empty_primary() -> pd.DataFrame:
    return pd.DataFrame(columns=[
        "value_time", "value", "variable_name", "configuration_name",
        "unit_name", "location_id",
    ])


def _empty_secondary() -> pd.DataFrame:
    return pd.DataFrame(columns=[
        "reference_time", "value_time", "value", "variable_name",
        "configuration_name", "unit_name", "location_id", "member",
    ])
