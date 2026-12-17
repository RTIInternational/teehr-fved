"""HydroForecast streamflow observation ingest.

Fetches the observations HydroForecast trains and verifies against for every
``hf-`` location and upserts them into ``primary_timeseries``: the source's
raw column as ``hydroforecast_observations_raw`` and Upstream's cleaned
series as ``hydroforecast_observations_clean``. Each site's source and
columns come from ``utils/hf_api_reference.csv``.
"""
import logging
from datetime import datetime, timedelta
from pathlib import Path

import pandas as pd
from prefect import flow, get_run_logger, task
from prefect.blocks.system import Secret
from prefect.cache_policies import NO_CACHE
from prefect.futures import wait
from prefect.task_runners import ThreadPoolTaskRunner
from teehr.fetching.utils import write_timeseries_parquet_file
from teehr.utils.utils import remove_dir_if_exists

from utils import hydroforecast_utils as hf
from workflows.utils.common_utils import (
    get_primary_location_ids,
    initialize_evaluation,
    load_to_warehouse,
)
from workflows.utils.time_utils import to_naive_utc

logging.getLogger("teehr").setLevel(logging.INFO)

API_KEY_SECRET = "hydroforecast-api-key"
# Sources revise recent values, so every run re-fetches this many days
LOOKBACK_DAYS = 14
# The client's rate limit sets the pace; a few workers keep it busy
TASK_RUNNER_MAX_WORKERS = 4
FAILURE_RATE_THRESHOLD = 0.25


def plan_sites(
    source_ids: list[str],
    sources: dict[str, hf.ObservationSource],
) -> tuple[dict[str, hf.ObservationSource], list[str], list[str]]:
    """Split sites into those to fetch, those with no source, and unknown ones.

    Returns
    -------
    tuple
        ``(to_fetch, no_source, missing)``: sources to fetch keyed by source
        ID, source IDs the reference CSV marks as having no observations, and
        source IDs it does not list at all.
    """
    to_fetch, no_source, missing = {}, [], []
    for source_id in source_ids:
        entry = sources.get(hf.site_id_from_source_id(source_id))
        if entry is None:
            missing.append(source_id)
        elif entry.source is None:
            no_source.append(source_id)
        else:
            to_fetch[source_id] = entry
    return to_fetch, no_source, missing


@task(cache_policy=NO_CACHE)
def fetch_site_observations_to_cache(
    client: hf.HydroForecastClient,
    source_id: str,
    source: hf.ObservationSource,
    start: datetime,
    end: datetime,
    cache_dir: Path,
) -> int:
    """Fetch one site's raw and clean observations into the cache.

    A series with too few values to tell hourly from daily is skipped with a
    warning; the next run's lookback usually has enough.

    Returns
    -------
    int
        The number of rows cached.
    """
    logger = get_run_logger()
    site_id = hf.site_id_from_source_id(source_id)
    location_id = f"{hf.LOCATION_PREFIX}-{source_id}"
    series = {
        hf.RAW_CONFIGURATION: source.raw_column,
        hf.CLEAN_CONFIGURATION: source.clean_column,
    }
    series = {name: column for name, column in series.items() if column}

    results = client.fetch_observations(site_id, source.source, list(series.values()), start, end)

    rows = 0
    for configuration_name, column in series.items():
        try:
            df = hf.observations_to_dataframe(results, location_id, column, configuration_name)
        except hf.InsufficientDataError:
            logger.warning(
                f"{location_id} {column}: only one value since {start}; skipping it this run."
            )
            continue
        if df.empty:
            logger.info(f"{location_id} {column}: no values since {start}.")
            continue
        write_timeseries_parquet_file(
            filepath=cache_dir / f"{source_id}_{configuration_name}.parquet",
            data=df,
            timeseries_type="primary",
            overwrite_output=True,
        )
        rows += len(df)

    logger.info(f"{location_id}: cached {rows} rows from {source.source}")
    return rows


@flow(
    flow_run_name="ingest-hydroforecast-obs",
    task_runner=ThreadPoolTaskRunner(max_workers=TASK_RUNNER_MAX_WORKERS),
    timeout_seconds=60 * 60,
)
def ingest_hydroforecast_obs(
    temp_dir_path: str | Path,
    end_dt: str | datetime | pd.Timestamp | None = None,
    num_lookback_days: int = LOOKBACK_DAYS,
    start_spark_cluster: bool = False,
) -> None:
    """HydroForecast streamflow observation ingest.

    Parameters
    ----------
    temp_dir_path : str | Path
        Scratch directory for the evaluation and the fetch cache.
    end_dt : str | datetime | pd.Timestamp | None
        Fetch observations before this time. Defaults to now.
    num_lookback_days : int
        Fetch this many days before ``end_dt``. Values already stored are
        updated, so raise it to backfill.
    start_spark_cluster : bool
        Start Spark executors rather than running Spark locally.

    Notes
    -----
    Sites the reference CSV marks as having no source are skipped. Sites it
    does not list fail the run, after every other site has been loaded.
    """
    logger = get_run_logger()
    end_dt = to_naive_utc(end_dt)
    start_dt = end_dt - timedelta(days=num_lookback_days)
    client = hf.HydroForecastClient(Secret.load(API_KEY_SECRET).get())

    ev = initialize_evaluation(
        temp_dir_path=temp_dir_path,
        start_spark_cluster=start_spark_cluster,
        update_configs={"spark.sql.shuffle.partitions": "4"},
    )
    try:
        source_ids = get_primary_location_ids(ev, hf.LOCATION_PREFIX)
        if not source_ids:
            raise RuntimeError(
                f"No {hf.LOCATION_PREFIX}- locations or aliases in the warehouse."
            )
        to_fetch, no_source, missing = plan_sites(source_ids, hf.load_observation_sources())
        if no_source:
            logger.info(f"No observation source, skipping: {', '.join(no_source)}")
        if missing:
            logger.error(f"Not in {hf.REFERENCE_CSV.name}: {', '.join(missing)}")

        cache_dir = Path(ev.cache_dir, "fetching", "hydroforecast", "observations")
        remove_dir_if_exists(cache_dir)
        cache_dir.mkdir(parents=True)

        logger.info(f"Fetching observations for {len(to_fetch)} sites from {start_dt} to {end_dt}")
        futures = [
            fetch_site_observations_to_cache.submit(
                client=client,
                source_id=source_id,
                source=source,
                start=start_dt,
                end=end_dt,
                cache_dir=cache_dir,
            )
            for source_id, source in to_fetch.items()
        ]
        done, _ = wait(futures)
        failed = sum(not future.state.is_completed() for future in done)
        total = len(futures)
        logger.info(f"Fetched observations: {total - failed} sites succeeded, {failed} failed")

        if total and failed / total > FAILURE_RATE_THRESHOLD:
            raise RuntimeError(
                f"HydroForecast fetch failed for {failed}/{total} sites, more than "
                f"{FAILURE_RATE_THRESHOLD:.0%}."
            )

        if any(cache_dir.glob("*.parquet")):
            load_to_warehouse(
                ev=ev,
                in_path=cache_dir,
                table_name="primary_timeseries",
                write_mode="upsert",
            )
        else:
            logger.info("No observations; skipping the load.")

        if missing:
            raise RuntimeError(
                f"{len(missing)} {hf.LOCATION_PREFIX}- sites are not in "
                f"{hf.REFERENCE_CSV.name}: {', '.join(missing)}. Add them, with "
                "source 'none' if they have no observations."
            )
    finally:
        ev.spark.stop()
