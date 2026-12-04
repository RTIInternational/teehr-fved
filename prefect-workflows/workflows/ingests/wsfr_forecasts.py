"""Load archived WSFR inference outputs from S3 into the TEEHR warehouse."""

from datetime import date, datetime, timedelta, timezone
import json
import os
from pathlib import Path

import obstore
from obstore.store import from_url
import pandas as pd
from prefect import flow, get_run_logger, task
from prefect.cache_policies import NO_CACHE
from prefect.context import get_run_context

from teehr import Configuration, Unit, Variable
from teehr.utils.utils import remove_dir_if_exists
from workflows.models import wsf_utils as wsf
from workflows.ingests.utils import water_supply_utils
from workflows.ingests.utils.water_supply_utils import SECONDARY_COLUMNS
from workflows.utils.common_utils import (
    get_secondary_location_ids,
    initialize_evaluation,
)

LOOKBACK_DAYS = 14
ISSUE_DAYS = (1, 8, 15, 22)
LOCATION_ID_PREFIX = "wsfr"
CONFIGURATION_NAMES = {
    solution: f"wsfr_{solution}_forecast" for solution in wsf.MODEL_PACKAGES
}
KAF_TO_CUBIC_METERS = 1000 * water_supply_utils.AF_TO_CUBIC_METERS
UNIT_NAME = "m^3"


def output_store(uri: str):
    """Object store rooted at the WSF inference output prefix."""
    bucket, prefix = wsf.s3_location(uri)
    endpoint = os.getenv("WSF_S3_ENDPOINT_URL") or os.getenv("REMOTE_CATALOG_S3_ENDPOINT")
    config = {"endpoint": endpoint} if endpoint else None
    # Local S3 is served over plain HTTP in-cluster; obstore rejects http:// otherwise.
    client_options = {"allow_http": True} if str(endpoint).startswith("http://") else None
    return from_url(f"s3://{bucket}/{prefix}", config=config, client_options=client_options)


def candidate_issue_dates(end: date, num_lookback_days: int) -> list[date]:
    days = (end - timedelta(days=offset) for offset in range(num_lookback_days + 1))
    return sorted(day for day in days if day.day in ISSUE_DAYS and 1 <= day.month <= 7)


def format_warehouse_forecasts(
    frame: pd.DataFrame,
    solution: str,
    warehouse_site_ids: list[str],
    metadata: dict[str, dict],
) -> pd.DataFrame:
    """Format archived seasonal quantiles for crosswalked WSFR sites."""
    selected = frame.loc[frame["site_id"].isin(warehouse_site_ids)].copy()
    if selected.empty:
        return pd.DataFrame(columns=SECONDARY_COLUMNS)

    selected["reference_time"] = pd.to_datetime(selected["issue_date"], utc=True)
    selected["variable_name"] = [
        f"volume_{metadata[site]['season_start_month']:02d}"
        f"{metadata[site]['season_end_month']:02d}_sum"
        for site in selected["site_id"]
    ]
    selected["value_time"] = [
        water_supply_utils.window_months(
            variable_name, water_supply_utils.water_year(reference_time)
        )[0].tz_localize("UTC")
        for variable_name, reference_time in zip(
            selected["variable_name"], selected["reference_time"]
        )
    ]
    selected["configuration_name"] = CONFIGURATION_NAMES[solution]
    selected["unit_name"] = UNIT_NAME
    selected["location_id"] = LOCATION_ID_PREFIX + "-" + selected["site_id"]
    formatted = selected.melt(
        id_vars=[column for column in SECONDARY_COLUMNS if column not in ("value", "member")],
        value_vars=[f"volume_{quantile}" for quantile in wsf.QUANTILES],
        var_name="member",
        value_name="value",
    )
    formatted["member"] = formatted["member"].map({
        f"volume_{quantile}": f"p{100 - quantile}" for quantile in wsf.QUANTILES
    })
    formatted["value"] *= KAF_TO_CUBIC_METERS
    return formatted[SECONDARY_COLUMNS]


@task(cache_policy=NO_CACHE)
def fetch_latest_forecast(store, solution: str, issue: date, cache_dir: Path):
    """Download and validate the latest succeeded archived run and its site metadata."""
    logger = get_run_logger()
    prefix = f"{solution}/{issue.isoformat()}/"
    objects = {item["path"] for batch in obstore.list(store, prefix=prefix) for item in batch}
    records = []
    for path in sorted(key for key in objects if key.endswith("/run.json")):
        record = json.loads(bytes(obstore.get(store, path).bytes()))
        run_prefix = path.rsplit("/", 1)[0]
        required = {f"{run_prefix}/forecast.csv", f"{run_prefix}/metadata.csv"}
        if record.get("status") == "succeeded" and required <= objects:
            records.append((record.get("finished_at") or "", run_prefix, record))
    if not records:
        logger.info("No succeeded %s run archived for %s", solution, issue)
        return None
    _, run_prefix, record = max(records, key=lambda item: item[0])
    local = cache_dir / solution / issue.isoformat()
    local.mkdir(parents=True, exist_ok=True)
    for name in ("forecast.csv", "metadata.csv"):
        (local / name).write_bytes(bytes(obstore.get(store, f"{run_prefix}/{name}").bytes()))
    frame = wsf.validate_forecast(
        local / "forecast.csv", issue, record["sites"], record.get("strict_ensemble", True)
    )
    metadata = wsf.read_site_metadata(local / "metadata.csv")
    missing = set(frame["site_id"]) - metadata.keys()
    if missing:
        raise ValueError(f"Archived metadata.csv lacks forecast sites: {sorted(missing)}")
    logger.info("Using %s (%s rows)", run_prefix, len(frame))
    return frame, metadata


def register_domains(ev, formatted: pd.DataFrame) -> None:
    entries = [
        *[
            (ev.configurations, Configuration(
                name=CONFIGURATION_NAMES[solution],
                timeseries_type="secondary",
                description=f"WSFR {solution} seasonal water supply volume forecasts",
            ))
            for solution, name in CONFIGURATION_NAMES.items()
            if name in set(formatted["configuration_name"])
        ],
        (ev.units, Unit(name="m^3", long_name="Cubic Meter")),
        *[
            (ev.variables, Variable(
                name=variable_name,
                long_name=f"Seasonal summed water supply volume ({variable_name.split('_')[1]})",
            ))
            for variable_name in sorted(formatted["variable_name"].unique())
        ],
    ]
    for table, entry in entries:
        if table.filter(
            {"column": "name", "operator": "=", "value": entry.name}
        ).to_pandas().empty:
            table.add(entry)


@flow(flow_run_name="ingest-wsfr-forecasts", timeout_seconds=60 * 60)
def ingest_wsfr_forecasts(
    temp_dir_path: str,
    solutions: list[str] | None = None,
    issue_dates: list[str] | None = None,
    end_date: str | None = None,
    num_lookback_days: int = LOOKBACK_DAYS,
    output_s3_uri: str | None = None,
    start_spark_cluster: bool = False,
) -> dict:
    """Upsert archived WSFR forecasts for crosswalked sites into secondary_timeseries.

    Reads the latest succeeded inference run per solution and issue date from
    ``{output_s3_uri}/{solution}/{issue_date}/{flow_run_id}/{attempt}/``, using
    its ``forecast.csv`` and the archived ``metadata.csv`` season windows.
    Without ``issue_dates``, scans WSFR issue dates in the ``num_lookback_days``
    before ``end_date`` (defaults to the scheduled or current UTC date).
    """
    logger = get_run_logger()
    selected_solutions = solutions or list(wsf.MODEL_PACKAGES)
    unknown = set(selected_solutions) - wsf.MODEL_PACKAGES.keys()
    if unknown:
        raise ValueError(f"Unknown solutions: {sorted(unknown)}")
    if issue_dates:
        issues = sorted({wsf.resolve_issue_date(value) for value in issue_dates})
    else:
        if end_date:
            end = date.fromisoformat(end_date)
        else:
            scheduled = get_run_context().flow_run.expected_start_time
            end = (scheduled or datetime.now(timezone.utc)).astimezone(timezone.utc).date()
        issues = candidate_issue_dates(end, num_lookback_days)
    if not issues:
        logger.info("No WSFR issue dates in the requested window")
        return {"status": "skipped", "row_count": 0}

    store = output_store(output_s3_uri or os.getenv("WSF_OUTPUT_S3_URI", ""))
    work_dir = Path(temp_dir_path) / "wsf_forecasts"
    remove_dir_if_exists(work_dir)

    frames = {
        (solution, issue): result
        for solution in selected_solutions
        for issue in issues
        if (result := fetch_latest_forecast(store, solution, issue, work_dir / "csv")) is not None
    }
    if not frames:
        logger.info("No archived WSFR forecasts found for %s", [i.isoformat() for i in issues])
        return {"status": "skipped", "row_count": 0}

    ev = initialize_evaluation(
        temp_dir_path=temp_dir_path,
        start_spark_cluster=start_spark_cluster,
        update_configs={"spark.sql.shuffle.partitions": "4"},
    )
    try:
        warehouse_sites = get_secondary_location_ids(ev, LOCATION_ID_PREFIX)
        output_sites = set().union(*(set(frame["site_id"]) for frame, _ in frames.values()))
        skipped_sites = sorted(output_sites - set(warehouse_sites))
        if skipped_sites:
            logger.warning("Keeping unmapped WSFR sites in the S3 archive only: %s", skipped_sites)
        formatted = pd.concat(
            [
                format_warehouse_forecasts(frame, solution, warehouse_sites, metadata)
                for (solution, _), (frame, metadata) in frames.items()
            ],
            ignore_index=True,
        )
        summary = {
            "loaded": sorted(f"{solution}/{issue.isoformat()}" for solution, issue in frames),
            "row_count": len(formatted),
            "skipped_sites": skipped_sites,
        }
        if formatted.empty:
            logger.warning("No output sites have WSFR location crosswalks; skipping warehouse load")
            return {**summary, "status": "skipped"}

        register_domains(ev, formatted)
        water_years = formatted["reference_time"].map(water_supply_utils.water_year)
        for water_year, year_frame in formatted.groupby(water_years):
            water_supply_utils.cache_water_year(
                work_dir,
                water_year,
                {"secondary_timeseries": year_frame},
            )
        water_supply_utils.load_cached_timeseries(ev, work_dir)
        logger.info("Upserted %s WSFR forecast rows", len(formatted))
        return {**summary, "status": "succeeded"}
    finally:
        ev.spark.stop()
