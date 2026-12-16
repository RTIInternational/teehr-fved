"""NWRFC water supply parsing and formatting. Needs teehr and Prefect."""
from unittest.mock import Mock

import pandas as pd
import pytest

pytest.importorskip("teehr")
pytest.importorskip("prefect")

from utils import nwrfc_utils as nwrfc  # noqa: E402
from utils import water_supply_utils  # noqa: E402
from workflows.ingests import nwrfc_water_supply as nwrfc_flow  # noqa: E402

HEADER = "ID,Ensemble Date,Issuance Date,Start Month,End Month,"
FORECAST_PAGE = (
    "<title>Water Supply CSV File for LUCI1</title>\n<body >\n<pre>"
    "# Water Supply Forecast for BOISE - LUCKY PEAK DAM (LUCI1) <br>"
    "# Ensemble Model: ESP with 10 days of QPF forcing for water year 2026<br>"
    + HEADER + "Min FCST,90% FCST,75% FCST,50% FCST,25% FCST,10% FCST,Max FCST<br>"
    "LUCI1,2026-08-01,2026-08-01,APR,JUL,741.2,741.2,741.2,741.2,741.2,741.2,741.2<br>"
    "LUCI1,2026-04-15,2026-04-15,APR,JUL,500,600,650,700,750,800,900<br>"
    "LUCI1,2025-12-01,2025-12-01,APR,JUL,400,500,550,600,650,700,800<br>"
    "LUCI1,2025-07-03,2025-07-03,APR,JUL,300,400,450,500,550,600,700<br></pre></body>"
)
OLD_FORECAST_PAGE = (
    "<pre># Ensemble Model: ESP with 10 days of QPF forcing for water year 2014<br>"
    + HEADER + "90% FCST,70% FCST,50% FCST,30% FCST,10% FCST<br>"
    "LUCI1,2014-06-19,2014-06-19,APR,JUL,1033.11,1033.76,1034.5,1036.76,1043.23<br>"
    "LUCI1,2014-06-18,2014-06-19,APR,JUL,1033.1,1034.09,1034.54,1037.18,1044.68<br>"
    "LUCI1,2014-06-17,2014-06-17,APR,JUL,1030,1031,1032,1033,1034<br></pre>"
)
EMPTY_FORECAST_PAGE = (
    "<pre># Water Supply Forecast for GREEN - HOWARD HANSON DAM (HHDW1) <br>"
    + HEADER + "Min FCST,90% FCST,75% FCST,50% FCST,25% FCST,10% FCST,Max FCST<br></pre>"
)
RUNOFF_FILE = """#numID,ID,shef,water_year,descriptor,start_month,end_month,oct_ro,nov_ro,dec_ro,jan_ro,feb_ro,mar_ro,apr_ro,may_ro,jun_ro,jul_ro,aug_ro,sep_ro,station_information_description,run_date
13202000,LUCI1,QCMPA,2027,ADJ.VOLUME,oct,sep,37.52,47.63,25.05,,,,,,,,,,LUCI1W - Lucky Peak Dam (WATER SUPPLY),2026-12-16
13202000,LUCI1,QCMPA,2027,PCT.AVG,oct,sep,77.3,86.6,,,,,,,,,,,LUCI1W - Lucky Peak Dam (WATER SUPPLY),2026-12-16
13202000,LUCI1,QCMPA,2027,30YR.AVG,oct,sep,49,55,63,72,82,180,327,470,323,113,52,45,LUCI1W - Lucky Peak Dam (WATER SUPPLY),2026-12-16
12505000,PARW1,QCMPA,2027,ADJ.VOLUME,oct,sep,67.78,102.47,105.68,,,,,,,,,,PARW1W - Yakima R nr Parker (WATER SUPPLY),2026-12-16
"""


def test_forecast_page_parses_the_window_and_members():
    variable_name, df = nwrfc.parse_forecast_csv(FORECAST_PAGE)
    assert variable_name == "volume_0407_sum"
    assert list(df.columns) == ["date", "min", "p90", "p75", "p50", "p25", "p10", "max"]
    assert list(df["date"]) == [pd.Timestamp(d) for d in ("2025-07-03", "2025-12-01", "2026-04-15", "2026-08-01")]
    assert df.loc[df["date"] == "2025-12-01", "p50"].item() == 600


def test_old_members_and_the_later_ensemble_for_a_shared_issue_date():
    variable_name, df = nwrfc.parse_forecast_csv(OLD_FORECAST_PAGE)
    assert variable_name == "volume_0407_sum"
    assert list(df.columns) == ["date", "p90", "p70", "p50", "p30", "p10"]
    assert df["date"].is_unique
    assert df.loc[df["date"] == "2014-06-19", "p90"].item() == 1033.11


def test_station_without_forecasts_returns_nothing():
    variable_name, df = nwrfc.parse_forecast_csv(EMPTY_FORECAST_PAGE)
    assert variable_name is None
    assert df.empty


def test_unexpected_forecast_page_raises():
    with pytest.raises(ValueError):
        nwrfc.parse_forecast_csv("<html>No forecasts</html>")
    with pytest.raises(ValueError):
        nwrfc.parse_forecast_csv(EMPTY_FORECAST_PAGE.replace("</pre>", HEADER + "95% FCST,50% FCST,5% FCST<br></pre>"))


def test_forecasts_are_formatted_at_the_window_start_and_stop_when_it_ends():
    variable_name, df = nwrfc.parse_forecast_csv(FORECAST_PAGE)
    sim = water_supply_utils.format_window_forecasts(
        df, variable_name, 2026, "nwrfc-LUCI1", "nwrfc_adjusted_esp10_forecast", nwrfc.NWRFC_TIME_ZONE
    )
    assert list(sim.columns) == water_supply_utils.SECONDARY_COLUMNS
    # The Aug 1 issue repeats the observed total, so it's dropped
    assert sim["reference_time"].nunique() == 3
    # Local midnight as naive UTC: PST in December, PDT in April
    assert (sim["value_time"] == pd.Timestamp(2026, 4, 1, 7)).all()
    assert pd.Timestamp(2025, 12, 1, 8) in set(sim["reference_time"])
    december_p50 = sim[(sim["reference_time"] == pd.Timestamp(2025, 12, 1, 8)) & (sim["member"] == "p50")]
    assert december_p50["value"].item() == pytest.approx(600 * water_supply_utils.KAF_TO_CUBIC_METERS)
    assert set(sim["unit_name"]) == {"m^3"}


def test_runoff_file_parses_adjusted_monthly_volumes():
    df = nwrfc.parse_runoff_file(RUNOFF_FILE)
    assert list(df.columns) == ["station_id", "value_time", "value", "run_date"]
    luci1 = df[df["station_id"] == "LUCI1"].set_index("value_time")["value"]
    assert luci1.to_dict() == {
        pd.Timestamp(2026, 10, 1): 37.52,
        pd.Timestamp(2026, 11, 1): 47.63,
        pd.Timestamp(2026, 12, 1): 25.05,
    }
    assert set(df["station_id"]) == {"LUCI1", "PARW1"}
    assert (df["run_date"] == pd.Timestamp(2026, 12, 16)).all()


def test_runoff_file_maps_every_month_to_its_calendar_year():
    full_year = RUNOFF_FILE.splitlines()[0] + "\n" + (
        "1,LUCI1,QCMPA,2026,ADJ.VOLUME,oct,sep,1,2,3,4,5,6,7,8,9,10,11,12,LUCI1W,2026-10-01\n"
    )
    df = nwrfc.parse_runoff_file(full_year).set_index("value_time")["value"]
    assert df.index.min() == pd.Timestamp(2025, 10, 1)
    assert df[pd.Timestamp(2026, 1, 1)] == 4
    assert df[pd.Timestamp(2026, 9, 1)] == 12


def test_runoff_files_are_listed_by_date(monkeypatch):
    response = Mock()
    response.json.return_value = [
        {"crumb": "ws_runoff", "path": "/runoff/download", "latest": "WSRunoff.2027.20261216.csv"},
        {"ts": "Dec 16, 2026 09:01:46 PST", "fn": "WSRunoff.2027.20261216.csv"},
        {"ts": "Oct 01, 2023 09:00:00 PDT", "fn": "WSRunoff.2024.20231001.csv"},
        {"ts": "Oct 01, 2023 09:00:00 PDT", "fn": "WSRunoff.2023.20231001.csv"},
        {"ts": "Oct 01, 2023 09:00:00 PDT", "fn": "README.txt"},
    ]
    monkeypatch.setattr(nwrfc.requests, "get", Mock(return_value=response))
    files = nwrfc.list_runoff_files.fn()
    assert list(files["file_name"]) == [
        "WSRunoff.2023.20231001.csv", "WSRunoff.2024.20231001.csv", "WSRunoff.2027.20261216.csv",
    ]
    assert list(files["date"]) == [pd.Timestamp(2023, 10, 1)] * 2 + [pd.Timestamp(2026, 12, 16)]


def _runoff(run_date, months):
    """A parsed runoff file for LUCI1 with ``months`` (month start -> kaf)."""
    return pd.DataFrame({
        "station_id": "LUCI1",
        "value_time": [pd.Timestamp(month) for month in months],
        "value": list(months.values()),
        "run_date": pd.Timestamp(run_date),
    })


def test_only_complete_months_of_the_water_year_are_kept():
    runoff = _runoff("2026-12-16", {"2025-09-01": 9, "2026-10-01": 37.52, "2026-11-01": 47.63, "2026-12-01": 25.05})
    months = nwrfc_flow.complete_months(runoff, 2027)
    assert list(months["value_time"]) == [pd.Timestamp(2026, 10, 1), pd.Timestamp(2026, 11, 1)]
    # On the 1st, the month before is complete
    months = nwrfc_flow.complete_months(_runoff("2026-12-01", {"2026-11-01": 47.63}), 2027)
    assert list(months["value"]) == [47.63]


@pytest.mark.parametrize(
    "run_date, expected",
    [
        ("2026-04-01", None),  # Nothing of the window yet
        ("2026-04-02", 10),  # April through Apr 1
        ("2026-05-01", 100),  # April complete
        ("2026-05-02", 105),
        ("2026-08-01", 100 + 200 + 300 + 400),
        ("2026-08-02", None),  # After the window
    ],
)
def test_running_total_through_the_day_before_the_run_date(run_date, expected):
    month_to_date = {"2026-04-02": 10, "2026-05-02": 5}
    months = {"2026-03-01": 1000, "2026-04-01": 100, "2026-05-01": 200, "2026-06-01": 300, "2026-07-01": 400}
    if run_date in month_to_date:
        current = pd.Timestamp(run_date).replace(day=1)
        months = {month: value for month, value in months.items() if pd.Timestamp(month) < current}
        months[str(current.date())] = month_to_date[run_date]
    totals = nwrfc_flow.running_totals(_runoff(run_date, months), "volume_0407_cumsum", 2026)
    if expected is None:
        assert totals.empty
    else:
        assert totals.to_dict("records") == [{
            "station_id": "LUCI1",
            "value_time": pd.Timestamp(run_date),
            "value": expected,
            "variable_name": "volume_0407_cumsum",
        }]


def test_running_total_skips_stations_missing_a_month():
    runoff = _runoff("2026-06-02", {"2026-04-01": 100, "2026-06-01": 5})
    assert nwrfc_flow.running_totals(runoff, "volume_0407_cumsum", 2026).empty


def test_observations_are_formatted_at_local_midnight():
    df = nwrfc_flow.format_observations(pd.DataFrame({
        "station_id": ["LUCI1"],
        "value_time": [pd.Timestamp(2026, 5, 2)],
        "value": [105.0],
        "variable_name": ["volume_0407_cumsum"],
    }))
    assert list(df.columns) == water_supply_utils.PRIMARY_COLUMNS
    row = df.iloc[0]
    assert row["location_id"] == "nwrfc-LUCI1"
    assert row["value_time"] == pd.Timestamp(2026, 5, 2, 7)
    assert row["value"] == pytest.approx(105 * water_supply_utils.KAF_TO_CUBIC_METERS)
    assert row["configuration_name"] == "nwrfc_adjusted_observed"
