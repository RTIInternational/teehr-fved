"""CBRFC seasonal water supply formatting and fetch handling. Needs teehr and Prefect."""
import logging
import sys
from datetime import date
from types import SimpleNamespace
from unittest.mock import Mock

import pandas as pd
import pytest

pytest.importorskip("teehr")
pytest.importorskip("prefect")

from utils import cbrfc_seasonal_utils as cbrfc  # noqa: E402
from workflows.ingests import cbrfc_seasonal_wsv_forecast as cbrfc_flow  # noqa: E402
# import preview_cbrfc_seasonal_ingest as preview  # noqa: E402

CSV = """Test Site April - July Runoff Forecast
Run Date,Obs,crx,c30,p50
2025-04-01,10,50,40,45
2025-04-02,12,51,41,46
2025-07-31,300,52,42,47
2025-08-01,301,,,
"""
APRIL_FIRST = pd.Timestamp(2025, 4, 1)


def _site_results(location_id="OAWU1"):
    forecast_df, variable_name = cbrfc._parse_seasonal_wsup_csv_text(CSV)
    return cbrfc._process_seasonal_wsup_site_data(
        location_id, forecast_df, variable_name, "volume_0407_cumsum", APRIL_FIRST
    )


def test_every_member_is_formatted_with_its_configuration():
    sim = _site_results()["sim"]
    assert len(sim) == 9
    assert set(sim["member"]) == {"crx", "c30", "p50"}
    assert dict(zip(sim["member"], sim["configuration_name"])) == {
        "crx": cbrfc.SIM_OFFICIAL_CONFIGURATION_NAME,
        "c30": cbrfc.SIM_OFFICIAL_CONFIGURATION_NAME,
        "p50": cbrfc.SIM_ESP_CONFIGURATION_NAME,
    }
    # Apr 1 local midnight (MDT) as naive UTC
    assert (sim["value_time"] == pd.Timestamp(2025, 4, 1, 6)).all()


@pytest.mark.parametrize("location_id", ["OAWU1", "cbrfc-OAWU1"])
def test_location_id_is_prefixed_once(location_id):
    results = _site_results(location_id)
    assert set(results["sim"]["location_id"]) == {"cbrfc-OAWU1"}
    assert set(results["obs"]["location_id"]) == {"cbrfc-OAWU1"}


def test_final_observed_value_is_the_total_stamped_after_the_window():
    sim, obs = _site_results().values()
    # Obs on Aug 1 is the volume through Jul 31; later rows are not the total
    later = obs.iloc[[-1]].assign(value_time=pd.Timestamp(2025, 8, 2, 6), value=-1.0)
    final = cbrfc.get_final_observed_value(
        pd.concat([obs, later], ignore_index=True),
        2025,
        "volume_0407_cumsum",
        "cbrfc-OAWU1",
    )
    assert final["variable_name"].tolist() == ["volume_0407_sum"]
    assert final["value"].tolist() == [obs["value"].iloc[-1]]
    assert final["value"].iloc[0] == pytest.approx(301 * cbrfc.KAF_TO_CUBIC_METERS)
    assert final["value_time"].iloc[0] == sim["value_time"].iloc[0]
    # Concatenation with the daily rows keeps a single datetime dtype
    combined = pd.concat([obs, final], ignore_index=True)
    assert pd.api.types.is_datetime64_any_dtype(combined["value_time"])
    assert combined["value_time"].dt.tz is None


def test_final_observed_value_waits_for_the_window_to_complete():
    # Through Jul 31 only: the Jul 31 row is the volume through Jul 30
    obs = _site_results()["obs"].iloc[:-1]
    final = cbrfc.get_final_observed_value(
        obs, 2025, "volume_0407_cumsum", "cbrfc-OAWU1"
    )
    assert final.empty


@pytest.mark.parametrize(
    "variable, year, total_date, start_utc",
    [
        ("volume_0102_cumsum", 2024, "2024-03-01 07:00", "2024-01-01 07:00"),
        ("volume_1009_cumsum", 2025, "2025-10-01 06:00", "2024-10-01 06:00"),
    ],
)
def test_final_observation_uses_variable_window(variable, year, total_date, start_utc):
    obs = _site_results()["obs"].iloc[[-1]].assign(
        variable_name=variable, value_time=pd.Timestamp(total_date)
    )
    final = cbrfc.get_final_observed_value(obs, year, variable, "OAWU1")
    assert final["value_time"].tolist() == [pd.Timestamp(start_utc)]
    assert final["value"].tolist() == obs["value"].tolist()
    assert final["reference_time"].isna().all()
    assert final["variable_name"].tolist() == [variable.replace("_cumsum", "_sum")]


@pytest.mark.parametrize("include_null_total", [False, True])
def test_missing_window_total_is_not_replaced_by_later_data(include_null_total):
    obs = _site_results()["obs"]
    later = obs.iloc[[-1]].assign(value_time=pd.Timestamp(2025, 8, 2, 6))
    frames = [obs.iloc[:-1], later]
    if include_null_total:
        frames.append(obs.iloc[[-1]].assign(value=float("nan")))
    final = cbrfc.get_final_observed_value(
        pd.concat(frames, ignore_index=True),
        2025,
        "volume_0407_cumsum",
        "OAWU1",
    )
    assert final.empty


def test_truncated_zero_placeholder_is_not_ingested_as_data():
    placeholder = "2025-04-03,,,,,,0"
    genuine_zero_obs = ",".join(["2025-04-04"] + [""] * 12 + ["0"])
    csv_text = (
        "Test Site April - July Runoff Forecast\n"
        "Run Date,max,p10,p30,p50,p70,p90,min,crx,c30,cmp,c70,crn,Obs\n"
        f"{placeholder}\n{genuine_zero_obs}\n"
    )

    raw, _ = cbrfc._parse_seasonal_wsup_csv_text(csv_text)
    parsed = raw.set_index("Run Date")
    assert parsed.loc["2025-04-03"].isna().all()
    assert parsed.loc["2025-04-04", "Obs"] == "0"

    observations = cbrfc._extract_observed_timeseries(raw)
    assert observations["Run Date"].tolist() == [pd.Timestamp("2025-04-04")]
    assert observations["Obs"].tolist() == [0.0]


@pytest.mark.parametrize("values, warn", [([0, 10, 0, 0, 12], True), ([0, 0, 10, 9], False)])
def test_zero_observations_are_preserved_with_contextual_warning(monkeypatch, values, warn):
    run_logger = Mock()
    monkeypatch.setattr(cbrfc, "get_run_logger", lambda: run_logger)
    raw = pd.DataFrame(
        {
            "Run Date": pd.date_range("2024-05-01", periods=len(values)),
            "Obs": values,
            "p50": [50] * len(values),
        }
    ).iloc[::-1]
    results = cbrfc._process_seasonal_wsup_site_data(
        "DLAC2", raw, "volume_0407_sum", "volume_0407_cumsum", pd.Timestamp(2024, 4, 1)
    )
    obs = results["obs"].sort_values("value_time")
    assert obs["value"].tolist() == pytest.approx(
        [v * cbrfc.KAF_TO_CUBIC_METERS for v in values]
    )
    assert len(results["sim"]) == len(values)
    if warn:
        run_logger.warning.assert_called_once()
        message = run_logger.warning.call_args.args[0]
        assert "DLAC2" in message
        assert "2 zero cumulative observations" in message
        assert "2024-05-03 through 2024-05-04" in message
        assert "preserving published values" in message
    else:
        run_logger.warning.assert_not_called()


@pytest.mark.parametrize("error_type", [ValueError, RuntimeError])
def test_fetch_returns_successes_and_site_failures(monkeypatch, error_type):
    def fetch(site_id, year, timeout=30):
        if site_id == "BAD":
            raise error_type("test outage")
        return cbrfc._parse_seasonal_wsup_csv_text(CSV)

    monkeypatch.setattr(cbrfc, "_fetch_seasonal_wsup_timeseries", fetch)
    sim, obs, failures = cbrfc.fetch_seasonal_wsup_forecasts(["OAWU1", "BAD"], 2025)
    assert set(sim["location_id"]) == set(obs["location_id"]) == {"cbrfc-OAWU1"}
    assert failures == {"BAD": "test outage"}

    sim, obs, failures = cbrfc.fetch_seasonal_wsup_forecasts(["BAD"], 2025)
    assert sim.empty and obs.empty
    assert failures == {"BAD": "test outage"}


def test_primary_and_secondary_locations_are_filtered_independently(monkeypatch):
    monkeypatch.setattr(
        cbrfc, "_fetch_seasonal_wsup_timeseries",
        lambda *args, **kwargs: cbrfc._parse_seasonal_wsup_csv_text(CSV),
    )
    sim, primary, failures = cbrfc_flow._process_water_year(
        ["OAWU1", "cbrfc-DLAC2"], {"cbrfc-DLAC2"}, {"cbrfc-OAWU1"}, 2025
    )
    assert set(sim["location_id"]) == {"cbrfc-DLAC2"}
    assert set(primary["location_id"]) == {"cbrfc-OAWU1"}
    assert len(primary[primary["variable_name"] == "volume_0407_sum"]) == 1
    assert not failures


# def test_preview_writes_good_data_before_reporting_failures(monkeypatch, tmp_path):
#     def fetch(site_id, year, timeout=30):
#         if site_id == "BAD":
#             raise RuntimeError("test outage")
#         return cbrfc._parse_seasonal_wsup_csv_text(CSV)

#     monkeypatch.setattr(cbrfc, "_fetch_seasonal_wsup_timeseries", fetch)
#     monkeypatch.setattr(
#         sys, "argv",
#         [
#             "preview_cbrfc_seasonal_ingest.py", "--location", "cbrfc-OAWU1", "BAD",
#             "--water-year", "2025", "--output-dir", str(tmp_path),
#         ],
#     )
#     with pytest.raises(RuntimeError, match="Preview is incomplete.*BAD"):
#         preview.main()
#     for table in ("primary_timeseries", "secondary_timeseries"):
#         rows = pd.read_csv(tmp_path / f"{table}.csv")
#         assert set(rows["location_id"]) == {"cbrfc-OAWU1"}


@pytest.fixture
def flow_environment(monkeypatch, tmp_path):
    ev = SimpleNamespace(cache_dir=tmp_path, spark=Mock())
    loaded = Mock()
    cached = Mock(wraps=cbrfc_flow.water_supply_utils.cache_water_year)

    monkeypatch.setattr(cbrfc_flow, "initialize_evaluation", lambda **kwargs: ev)
    monkeypatch.setattr(
        cbrfc_flow, "get_secondary_location_ids", lambda *args, **kwargs: ["OAWU1", "BAD"]
    )
    monkeypatch.setattr(
        cbrfc_flow, "get_primary_location_ids", lambda *args, **kwargs: ["OAWU1", "BAD"]
    )
    monkeypatch.setattr(
        cbrfc_flow, "get_run_logger", lambda: logging.getLogger("cbrfc-test")
    )
    monkeypatch.setattr(cbrfc_flow.water_supply_utils, "cache_water_year", cached)
    monkeypatch.setattr(
        cbrfc_flow.water_supply_utils, "load_cached_timeseries", loaded
    )
    return SimpleNamespace(ev=ev, cached=cached, loaded=loaded)


@pytest.mark.parametrize("all_sites_fail", [False, True])
def test_site_failures_are_reported_after_loading_good_years(
    monkeypatch, tmp_path, flow_environment, all_sites_fail
):
    env = flow_environment
    requests = []

    def fetch(site_id, year, timeout=30):
        requests.append((site_id, year))
        if year == 2025 and (all_sites_fail or site_id == "BAD"):
            raise RuntimeError("test outage")
        return cbrfc._parse_seasonal_wsup_csv_text(CSV.replace("2025", str(year)))

    monkeypatch.setattr(cbrfc, "_fetch_seasonal_wsup_timeseries", fetch)
    expected_years = [2024, 2026] if all_sites_fail else [2024, 2025, 2026]

    def load(ev, cache_dir):
        assert [call.args[1] for call in env.cached.call_args_list] == expected_years
        for year in expected_years:
            primary = pd.read_parquet(cache_dir / "primary_timeseries" / f"wy{year}.parquet")
            final = primary[primary["variable_name"] == "volume_0407_sum"]
            expected_sites = {"cbrfc-OAWU1"} if year == 2025 else {"cbrfc-OAWU1", "cbrfc-BAD"}
            assert set(final["location_id"]) == expected_sites
            assert final["value_time"].eq(pd.Timestamp(year, 4, 1, 6)).all()
            assert primary["reference_time"].isna().all()

    env.loaded.side_effect = load
    with pytest.raises(RuntimeError, match="Successfully processed data was loaded") as error:
        cbrfc_flow.ingest_cbrfc_seasonal_wsv_forecasts.fn(
            temp_dir_path=tmp_path,
            start_WY=2024,
            end_WY=2026,
        )

    assert requests == [(site, year) for year in (2024, 2025, 2026) for site in ("BAD", "OAWU1")]
    assert "2025" in str(error.value)
    assert "'BAD': 'test outage'" in str(error.value)
    env.loaded.assert_called_once()
    env.ev.spark.stop.assert_called_once()


def test_default_years_accept_valid_empty_responses(monkeypatch, tmp_path, flow_environment):
    env = flow_environment
    requests = []

    def fetch(site_id, year, timeout=30):
        requests.append(year)
        return cbrfc._parse_seasonal_wsup_csv_text("\n".join(CSV.splitlines()[:2]))

    monkeypatch.setattr(cbrfc, "_fetch_seasonal_wsup_timeseries", fetch)
    monkeypatch.setattr(cbrfc_flow, "date", SimpleNamespace(today=lambda: date(2026, 12, 9)))
    cbrfc_flow.ingest_cbrfc_seasonal_wsv_forecasts.fn(temp_dir_path=tmp_path)
    assert requests == [2026, 2026, 2027, 2027]
    env.cached.assert_not_called()
    env.loaded.assert_called_once()
    env.ev.spark.stop.assert_called_once()


def test_spark_stops_if_loading_fails(monkeypatch, tmp_path, flow_environment):
    env = flow_environment
    monkeypatch.setattr(
        cbrfc, "_fetch_seasonal_wsup_timeseries",
        lambda *args, **kwargs: cbrfc._parse_seasonal_wsup_csv_text(CSV),
    )
    env.loaded.side_effect = RuntimeError("warehouse unavailable")
    with pytest.raises(RuntimeError, match="warehouse unavailable"):
        cbrfc_flow.ingest_cbrfc_seasonal_wsv_forecasts.fn(
            temp_dir_path=tmp_path, start_WY=2025, end_WY=2025
        )
    env.ev.spark.stop.assert_called_once()
