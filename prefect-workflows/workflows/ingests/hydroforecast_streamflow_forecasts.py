"""HydroForecast short-term streamflow forecast ingest.

Fetches Upstream Tech's HydroForecast short-term forecasts for every ``hf-``
location in the crosswalk and appends them to ``secondary_timeseries``.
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
from pyspark.sql import functions as F
from teehr.fetching.utils import write_timeseries_parquet_file
from teehr.utils.utils import remove_dir_if_exists

from utils import hydroforecast_utils as hf
from workflows.utils.common_utils import (
    get_secondary_location_ids,
    initialize_evaluation,
    load_to_warehouse,
)
from workflows.utils.time_utils import to_naive_utc

logging.getLogger("teehr").setLevel(logging.INFO)

API_KEY_SECRET = "hydroforecast-api-key"
# Sites with nothing stored yet start this far back in scheduled runs
NEW_SITE_LOOKBACK_DAYS = 2
# One request and one cache file per window, so backfills stay small in memory
FETCH_WINDOW = timedelta(days=7)
# The client's rate limit sets the pace; a few workers keep it busy
TASK_RUNNER_MAX_WORKERS = 4
FAILURE_RATE_THRESHOLD = 0.25


def plan_fetch_starts(
    source_ids: list[str],
    last_reference_times: dict[str, datetime],
    end_dt: datetime,
    num_lookback_days: int | None,
) -> dict[str, datetime]:
    """When to start fetching each site's forecasts, by issue time.

    With ``num_lookback_days`` every site starts that many days before
    ``end_dt`` (a backfill). Without it each site starts at its latest stored
    reference time, or ``NEW_SITE_LOOKBACK_DAYS`` back if it has none.

    The API filters on issue time but ``reference_time`` is the earlier
    initialization time, so starting at the latest reference time fetches
    that forecast again; the append load skips its rows.
    """
    if num_lookback_days is not None:
        start = end_dt - timedelta(days=num_lookback_days)
        return {source_id: start for source_id in source_ids}
    default_start = end_dt - timedelta(days=NEW_SITE_LOOKBACK_DAYS)
    return {
        source_id: last_reference_times.get(source_id, default_start)
        for source_id in source_ids
    }


@task(cache_policy=NO_CACHE)
def query_last_reference_times(ev, configuration_name: str) -> dict[str, datetime]:
    """Latest stored reference time for each ``hf-`` site, keyed by source ID."""
    rows = (
        ev.secondary_timeseries.to_sdf()
        .filter(
            (F.col("configuration_name") == configuration_name)
            & F.col("location_id").startswith(f"{hf.LOCATION_PREFIX}-")
        )
        .groupBy("location_id")
        .agg(F.max("reference_time").alias("reference_time"))
        .collect()
    )
    return {
        row["location_id"].split("-", 1)[1]: to_naive_utc(row["reference_time"])
        for row in rows
    }


@task(cache_policy=NO_CACHE)
def fetch_site_forecasts_to_cache(
    client: hf.HydroForecastClient,
    source_id: str,
    issued_after: datetime,
    issued_before: datetime,
    cache_dir: Path,
) -> int:
    """Fetch one site's forecasts into the cache, one file per window.

    Returns
    -------
    int
        The number of forecasts fetched.
    """
    logger = get_run_logger()
    site_id = hf.site_id_from_source_id(source_id)
    location_id = f"{hf.LOCATION_PREFIX}-{source_id}"

    count = 0
    for window_start, window_end in hf.iter_windows(issued_after, issued_before, FETCH_WINDOW):
        forecasts = client.fetch_forecasts(site_id, window_start, window_end, chunk=FETCH_WINDOW)
        if not forecasts:
            continue
        df = hf.forecasts_to_dataframe(forecasts, location_id)
        write_timeseries_parquet_file(
            filepath=cache_dir / f"{source_id}_{window_start:%Y%m%d%H%M}.parquet",
            data=df,
            timeseries_type="secondary",
            overwrite_output=True,
        )
        count += len(forecasts)

    logger.info(f"{location_id}: {count} forecasts issued after {issued_after}")
    return count


@flow(
    flow_run_name="ingest-hydroforecast-forecasts",
    task_runner=ThreadPoolTaskRunner(max_workers=TASK_RUNNER_MAX_WORKERS),
    timeout_seconds=60 * 60,
)
def ingest_hydroforecast_forecasts(
    temp_dir_path: str | Path,
    end_dt: str | datetime | pd.Timestamp | None = None,
    num_lookback_days: int | None = None,
    start_spark_cluster: bool = False,
) -> None:
    """HydroForecast short-term streamflow forecast ingest.

    Parameters
    ----------
    temp_dir_path : str | Path
        Scratch directory for the evaluation and the fetch cache.
    end_dt : str | datetime | pd.Timestamp | None
        Fetch forecasts issued before this time. Defaults to now.
    num_lookback_days : int | None
        Leave unset for scheduled runs: each site picks up after its latest
        stored forecast. Set it to backfill every site with forecasts issued
        in the days before ``end_dt``; forecasts already stored are skipped.
    start_spark_cluster : bool
        Start Spark executors rather than running Spark locally.
    """
    logger = get_run_logger()
    end_dt = to_naive_utc(end_dt)
    client = hf.HydroForecastClient(Secret.load(API_KEY_SECRET).get())

    ev = initialize_evaluation(
        temp_dir_path=temp_dir_path,
        start_spark_cluster=start_spark_cluster,
        update_configs={"spark.sql.shuffle.partitions": "4"},
    )
    try:
        source_ids = get_secondary_location_ids(ev, hf.LOCATION_PREFIX)
        if not source_ids:
            raise RuntimeError(
                f"No {hf.LOCATION_PREFIX}- locations in the crosswalk table."
            )

        last_reference_times = (
            {} if num_lookback_days is not None
            else query_last_reference_times(ev, hf.FORECAST_CONFIGURATION)
        )
        starts = plan_fetch_starts(source_ids, last_reference_times, end_dt, num_lookback_days)

        cache_dir = Path(ev.cache_dir, "fetching", "hydroforecast", "forecasts")
        remove_dir_if_exists(cache_dir)
        cache_dir.mkdir(parents=True)

        logger.info(f"Fetching forecasts for {len(source_ids)} sites issued before {end_dt}")
        futures = [
            fetch_site_forecasts_to_cache.submit(
                client=client,
                source_id=source_id,
                issued_after=starts[source_id],
                issued_before=end_dt,
                cache_dir=cache_dir,
            )
            for source_id in source_ids
        ]
        done, _ = wait(futures)
        failed = sum(not future.state.is_completed() for future in done)
        total = len(futures)
        logger.info(f"Fetched forecasts: {total - failed} sites succeeded, {failed} failed")

        if failed / total > FAILURE_RATE_THRESHOLD:
            raise RuntimeError(
                f"HydroForecast fetch failed for {failed}/{total} sites, more than "
                f"{FAILURE_RATE_THRESHOLD:.0%}."
            )

        if any(cache_dir.glob("*.parquet")):
            load_to_warehouse(
                ev=ev,
                in_path=cache_dir,
                table_name="secondary_timeseries",
                write_mode="append",
            )
        else:
            logger.info("No new forecasts; skipping the load.")
    finally:
        ev.spark.stop()
