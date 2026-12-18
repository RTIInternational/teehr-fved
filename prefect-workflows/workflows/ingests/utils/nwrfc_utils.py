"""Shared helpers for NWRFC (Northwest River Forecast Center) water supply ingests."""
from datetime import datetime
from io import StringIO
import re
from typing import Optional, Tuple

import pandas as pd
import requests
from prefect import task, get_run_logger

from utils.water_supply_utils import member_name


NWRFC_URL = "https://www.nwrfc.noaa.gov"
FORECAST_CSV_URL = f"{NWRFC_URL}/water_supply/ws_text.cgi"
RUNOFF_FILE_LIST_URL = f"{NWRFC_URL}/misc/downloads/downloads.php"
RUNOFF_FILE_URL = f"{NWRFC_URL}/runoff/download"
LOCATION_ID_PREFIX = "nwrfc"
HTTP_TIMEOUT_SECONDS = (30, 120)  # (connect, read)
NWRFC_TIME_ZONE = "America/Los_Angeles"

# Water supply forecast products (ws_text.cgi ``type``)
ESP10_PRODUCT = "ESP10"  # Official: ESP with 10 days of QPF
HEFS_PRODUCT = "ESPM"  # Experimental: HEFS with 15 days of QPF (MEFP)
ESP0_PRODUCT = "ESP0"  # Reference: ESP with no QPF
SEASONAL_WINDOW = "APR-JUL"

# Daily water supply runoff files, e.g. WSRunoff.2027.20261216.csv
RUNOFF_FILE_PATTERN = re.compile(r"^WSRunoff\.\d{4}\.(\d{8})\.csv$")
ADJUSTED_VOLUME = "ADJ.VOLUME"
RUNOFF_MONTHS = ["oct", "nov", "dec", "jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep"]


@task(retries=2, retry_delay_seconds=30)
def fetch_forecast_csv(station_id: str, product: str, water_year: int, window: str = SEASONAL_WINDOW) -> str:
    """Fetch one station's water supply forecasts for a product, water year and window."""
    logger = get_run_logger()
    params = {"id": station_id, "wy": water_year, "per": window, "type": product}
    logger.info(f"Fetching NWRFC water supply forecasts: {params}")
    response = requests.get(FORECAST_CSV_URL, params=params, timeout=HTTP_TIMEOUT_SECONDS)
    response.raise_for_status()
    return response.text


def parse_forecast_csv(html: str) -> Tuple[Optional[str], pd.DataFrame]:
    """Parse a water supply forecast CSV page.

    Returns the window variable name (e.g. ``volume_0407_sum``) and a DataFrame
    with ``date`` (issue date) and one column per member, in kaf. Returns
    ``(None, empty DataFrame)`` when the station has no forecasts for the
    product and year.

    Some old issue dates have two ensembles (from consecutive days); the
    later one is kept.
    """
    match = re.search(r"<pre>(.*?)</pre>", html, re.S)
    if match is None:
        raise ValueError("No <pre> block in NWRFC forecast page")
    lines = [line.strip() for line in re.split(r"<br\s*/?>|\n", match.group(1))]
    lines = [line for line in lines if line and not line.startswith("#")]
    if not lines or not lines[0].startswith("ID,") or any(line.startswith("ID,") for line in lines[1:]):
        raise ValueError(f"Unexpected NWRFC forecast table headers: {lines[:1]}")

    df = pd.read_csv(StringIO("\n".join(lines)))
    if df.empty:
        return None, pd.DataFrame()
    windows = df[["Start Month", "End Month"]].drop_duplicates()
    if len(windows) != 1:
        raise ValueError(f"More than one forecast window in NWRFC table: {windows.values.tolist()}")
    start_month, end_month = (datetime.strptime(month, "%b").month for month in windows.iloc[0])

    members = {column: member_name(column) for column in df.columns if column.endswith("FCST")}
    df = (
        df.sort_values("Ensemble Date")
        .drop_duplicates("Issuance Date", keep="last")
        .rename(columns=members)
        .assign(date=lambda frame: pd.to_datetime(frame["Issuance Date"], format="%Y-%m-%d"))
        .sort_values("date", ignore_index=True)
    )
    return (
        f"volume_{start_month:02d}{end_month:02d}_sum",
        df[["date", *members.values()]].astype({member: float for member in members.values()}),
    )


@task(retries=2, retry_delay_seconds=30)
def list_runoff_files() -> pd.DataFrame:
    """Daily water supply runoff files, with ``file_name`` and ``date``.

    File names carry a water year, but it isn't always the water year of the
    data (WSRunoff.2024.20231001.csv holds water year 2023), so use the
    ``water_year`` column of the parsed file instead.
    """
    response = requests.get(RUNOFF_FILE_LIST_URL, params={"type": "ws_runoff"}, timeout=HTTP_TIMEOUT_SECONDS)
    response.raise_for_status()
    rows = []
    for entry in response.json()[1:]:  # The first entry describes the list
        match = RUNOFF_FILE_PATTERN.match(entry["fn"])
        if match:
            rows.append((entry["fn"], pd.to_datetime(match.group(1), format="%Y%m%d")))
    return (
        pd.DataFrame(rows, columns=["file_name", "date"])
        .sort_values(["date", "file_name"], ignore_index=True)
    )


@task(retries=2, retry_delay_seconds=30)
def fetch_runoff_file(file_name: str) -> str:
    """Fetch one daily water supply runoff file."""
    response = requests.get(f"{RUNOFF_FILE_URL}/{file_name}", timeout=HTTP_TIMEOUT_SECONDS)
    response.raise_for_status()
    return response.text


def parse_runoff_file(text: str) -> pd.DataFrame:
    """Parse a daily water supply runoff file into monthly adjusted volumes.

    Returns ``station_id``, ``value_time`` (month start, local), ``value``
    (kaf) and ``run_date``, for months with a value. Months before the run
    date's month are complete; the run date's month holds the volume through
    the day before the run date.
    """
    df = pd.read_csv(StringIO(text))
    df = df[df["descriptor"] == ADJUSTED_VOLUME].melt(
        id_vars=["ID", "water_year", "run_date"],
        value_vars=[f"{month}_ro" for month in RUNOFF_MONTHS],
        var_name="month",
        value_name="value",
    ).dropna(subset=["value"])
    month = df["month"].str[:3].map({name: number for number, name in enumerate(RUNOFF_MONTHS)})
    df["value_time"] = pd.to_datetime(pd.DataFrame({
        "year": df["water_year"] - (month < 3),  # Oct-Dec belong to the year before
        "month": (month + 9) % 12 + 1,
        "day": 1,
    }))
    df["run_date"] = pd.to_datetime(df["run_date"], format="%Y-%m-%d")
    return (
        df.rename(columns={"ID": "station_id"})[["station_id", "value_time", "value", "run_date"]]
        .astype({"value": float})
        .reset_index(drop=True)
    )
