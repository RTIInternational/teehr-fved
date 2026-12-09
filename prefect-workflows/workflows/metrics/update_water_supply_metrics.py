"""Water supply forecast metrics by issue month.

Scores p50 window volume forecasts against their paired observed window
volumes, pooling all complete water years for each issue month.

The deployment's ``secondary_configurations`` parameter says which forecast
sources to score; the ``configuration_pairs`` table says which observations
each one is scored against.
"""

import logging
from datetime import date, datetime, timezone
from pathlib import Path

import teehr
from prefect import flow, get_run_logger, task
from prefect.cache_policies import NO_CACHE
from teehr import DeterministicMetrics as dm
from teehr import RowLevelCalculatedFields as rcf
from teehr import Signatures as s

from workflows.data_management.update_queryable_combinations import (
    update_queryable_combinations,
)
from workflows.ingests.utils.water_supply_utils import water_year
from workflows.utils.common_utils import (
    initialize_evaluation,
    set_table_properties,
    table_exists,
)

logging.getLogger("teehr").setLevel(logging.INFO)

WATER_SUPPLY_METRICS_TABLE_NAME = "water_supply_metrics_by_issue_month"

# Median members. Most sources name them "p50"; NRCS by number alone ("50")
# and CBRFC's official forecast "cmp" (most probable). Drop the extras once
# sources share a convention (teehr-fved#256).
MEMBERS = ["p50", "50", "cmp"]
WINDOW_VOLUME_FILTER = "variable_name RLIKE '^volume_[0-9]{4}_sum$'"

WATER_SUPPLY_METRICS_GROUPBY = [
    "location_id",
    "secondary_configuration_name",
    "secondary_variable_name",
    "unit_name",
    "member",
    "issue_month",
]

# Each month's first forecast is scored. Sources sometimes skip a day, so the
# first is taken from the month's first week rather than requiring the 1st; a
# longer outage drops the month instead of scoring a mid-month forecast.
FIRST_ISSUE_MAX_DAY = 7
FIRST_ISSUE_TIME_SQL = (
    "min(reference_time) OVER (PARTITION BY location_id, "
    "secondary_configuration_name, secondary_variable_name, member, "
    "value_time, trunc(reference_time, 'MM'))"
)

WATER_SUPPLY_METRICS = [
    # Water years pooled into each row
    s.Count(),
    dm.RootMeanSquareError(),
    dm.RelativeBias(),
    dm.KlingGuptaEfficiency(),
]
METRIC_COL_NAMES = [metric.output_field_name for metric in WATER_SUPPLY_METRICS]


def _sql_list(values: list[str]) -> str:
    return ", ".join(f"'{value}'" for value in values)


def current_water_year_start(today: date | None = None) -> date:
    """First day of the current (incomplete) water year."""
    today = today or datetime.now(timezone.utc).date()
    return date(water_year(today) - 1, 10, 1)


@task(cache_policy=NO_CACHE)
def get_paired_primary_configurations(
    ev: teehr.Evaluation,
    secondary_configurations: list[str],
) -> list[str]:
    """Primary configurations paired with the secondary configurations.

    Raises if any secondary configuration has no pair: unpaired, it would join
    every primary configuration at its sites and be scored more than once.
    """
    if not secondary_configurations:
        raise ValueError("No secondary configurations to score.")
    pairs_sdf = ev.configuration_pairs.to_sdf()
    if pairs_sdf is None:
        raise ValueError(
            "The configuration_pairs table does not exist. "
            "Apply the warehouse migrations before running this flow."
        )
    pairs = (
        pairs_sdf.filter(
            f"secondary_configuration_name IN ({_sql_list(secondary_configurations)})"
        )
        .select("primary_configuration_name", "secondary_configuration_name")
        .collect()
    )
    unpaired = sorted(
        set(secondary_configurations)
        - {row["secondary_configuration_name"] for row in pairs}
    )
    if unpaired:
        raise ValueError(
            f"Secondary configurations without configuration pairs: {unpaired}. "
            "Load their pairs before scoring them."
        )
    primary_configurations = sorted(
        {row["primary_configuration_name"] for row in pairs}
    )
    get_run_logger().info(
        f"Scoring {sorted(secondary_configurations)} against {primary_configurations}"
    )
    return primary_configurations


@task(cache_policy=NO_CACHE)
def write_water_supply_metrics(
    ev: teehr.Evaluation,
    output_table_name: str,
    primary_configurations: list[str],
    secondary_configurations: list[str],
    current_wy_start: date,
    write_mode: str = "overwrite",
) -> None:
    """Write water supply forecast metrics by issue month.

    Notes
    -----
    - Forecasts are joined to observations on the window start
      (``value_time``) and window variable (``volume_{MMNN}_sum``).
    - Only each month's first issue, from its first week, is scored, and
      only for windows in the issue's water year that started before the
      current water year.
    - Issue dates are local midnight, stored in UTC; Spark runs in UTC, so
      ``day()`` and ``month()`` of ``reference_time`` are the local dates.
    """
    logger = get_run_logger()
    logger.info(
        f"Creating water supply metrics table with write mode '{write_mode}', "
        f"excluding windows from {current_wy_start}..."
    )
    (
        ev.joined_timeseries_view(
            primary_filters=[
                f"configuration_name IN ({_sql_list(primary_configurations)})",
                WINDOW_VOLUME_FILTER,
            ],
            secondary_filters=[
                f"configuration_name IN ({_sql_list(secondary_configurations)})",
                f"member IN ({_sql_list(MEMBERS)})",
                WINDOW_VOLUME_FILTER,
            ],
        )
        .filter(
            [
                f"day(reference_time) <= {FIRST_ISSUE_MAX_DAY}",
                f"value_time < '{current_wy_start.isoformat()}'",
                # Same water year (Oct-Sep), so next-season issues aren't pooled
                # with in-season ones
                "year(add_months(reference_time, 3)) = year(add_months(value_time, 3))",
            ]
        )
        .add_calculated_fields(
            [
                rcf.GenericSQL(
                    output_field_name="first_issue_time",
                    sql_statement=FIRST_ISSUE_TIME_SQL,
                )
            ]
        )
        .filter("reference_time = first_issue_time")
        .add_calculated_fields(
            [
                rcf.Month(
                    input_field_name="reference_time",
                    output_field_name="issue_month",
                )
            ]
        )
        .aggregate(
            metrics=WATER_SUPPLY_METRICS,
            group_by=WATER_SUPPLY_METRICS_GROUPBY,
        )
        .add_geometry()
        .write_to(
            table_name=output_table_name,
            write_mode=write_mode,
        )
    )


@flow(flow_run_name="update-water-supply-metrics-table", timeout_seconds=60 * 60)
def update_water_supply_metrics_table(
    temp_dir_path: str | Path,
    secondary_configurations: list[str],
    start_spark_cluster: bool = False,
) -> None:
    """Create the water supply forecast metrics table.

    Parameters
    ----------
    secondary_configurations : list[str]
        The forecast configurations to score. Each must have a row in the
        ``configuration_pairs`` table naming the observed configuration it is
        scored against.

    Notes
    -----
    - Re-created each run, since every complete water year is pooled.
    - Run after the water supply ingests.
    """
    logger = get_run_logger()

    ev = initialize_evaluation(
        temp_dir_path=temp_dir_path,
        start_spark_cluster=start_spark_cluster,
    )
    primary_configurations = get_paired_primary_configurations(
        ev=ev,
        secondary_configurations=secondary_configurations,
    )

    logger.info("Calculating and writing water supply metrics by issue month...")
    write_mode = (
        "overwrite"
        if table_exists(ev=ev, table_name=WATER_SUPPLY_METRICS_TABLE_NAME)
        else "create_or_replace"
    )
    write_water_supply_metrics(
        ev=ev,
        output_table_name=WATER_SUPPLY_METRICS_TABLE_NAME,
        primary_configurations=primary_configurations,
        secondary_configurations=secondary_configurations,
        current_wy_start=current_water_year_start(),
        write_mode=write_mode,
    )
    set_table_properties(
        ev=ev,
        table_name=WATER_SUPPLY_METRICS_TABLE_NAME,
        properties={
            "description": (
                "Water supply p50 forecast metrics by location, window and "
                "issue month, pooled over complete water years"
            ),
            "group_by": ", ".join(WATER_SUPPLY_METRICS_GROUPBY),
            "metrics": ", ".join(METRIC_COL_NAMES),
        },
    )
    logger.info("Water supply metrics table created.")

    # Update cached table as a subflow
    update_queryable_combinations(temp_dir_path=temp_dir_path)
