import logging
from datetime import datetime, timedelta

import pandas as pd
import pytest

pytest.importorskip("teehr")

import hydroforecast_streamflow_forecasts as hff  # noqa: E402
from utils import hydroforecast_utils as hf  # noqa: E402

END = datetime(2026, 12, 17, 12)


# --------------------------------------------------------------------------
# Fetch windows
# --------------------------------------------------------------------------

def test_scheduled_run_starts_each_site_at_its_latest_reference_time():
    stored = datetime(2026, 12, 17, 0)
    starts = hff.plan_fetch_starts(
        ["folsom_lake", "canyon_ferry"], {"folsom_lake": stored}, END, None
    )
    assert starts == {
        "folsom_lake": stored,
        "canyon_ferry": END - timedelta(days=hff.NEW_SITE_LOOKBACK_DAYS),
    }


def test_backfill_starts_every_site_at_the_lookback():
    starts = hff.plan_fetch_starts(
        ["folsom_lake", "canyon_ferry"], {"folsom_lake": datetime(2026, 12, 17)}, END, 30
    )
    assert set(starts.values()) == {END - timedelta(days=30)}


# --------------------------------------------------------------------------
# Per-site fetch
# --------------------------------------------------------------------------

def _forecast(init_utc: str) -> dict:
    init = pd.Timestamp(init_utc, tz="UTC")
    valid = [(init + timedelta(hours=h)).isoformat() for h in range(3)]
    return {
        "issueTime": (init + timedelta(hours=12)).isoformat(),
        "initializationTime": init.isoformat(),
        "validTimes": valid,
        "data": {column: [1.0, 2.0, 3.0] for column in hf.FORECAST_MEMBERS},
    }


class _FakeClient:
    def __init__(self, forecasts_by_window_start):
        self.forecasts = forecasts_by_window_start
        self.calls = []

    def fetch_forecasts(self, site_id, issued_after, issued_before, chunk):
        self.calls.append((site_id, issued_after, issued_before))
        return self.forecasts.get(issued_after, [])


@pytest.fixture
def plain_logger(monkeypatch):
    monkeypatch.setattr(hff, "get_run_logger", lambda: logging.getLogger("test"))


def test_site_fetch_writes_one_file_per_window_with_forecasts(tmp_path, plain_logger):
    start = datetime(2026, 12, 1)
    client = _FakeClient({
        start: [_forecast("2026-12-01T00:00"), _forecast("2026-12-01T06:00")],
        # second window is empty
    })

    count = hff.fetch_site_forecasts_to_cache.fn(
        client=client,
        source_id="folsom_lake",
        issued_after=start,
        issued_before=start + timedelta(days=10),
        cache_dir=tmp_path,
    )

    assert count == 2
    assert [call[1:] for call in client.calls] == [
        (start, start + timedelta(days=7)),
        (start + timedelta(days=7), start + timedelta(days=10)),
    ]
    assert client.calls[0][0] == "bureau-of-reclamation-folsom-lake"

    files = sorted(tmp_path.glob("*.parquet"))
    assert [f.name for f in files] == ["folsom_lake_202612010000.parquet"]
    df = pd.read_parquet(files[0])
    assert len(df) == 2 * 3 * len(hf.FORECAST_MEMBERS)
    assert set(df["location_id"]) == {"hf-folsom_lake"}
    assert set(df["configuration_name"]) == {hf.FORECAST_CONFIGURATION}


# --------------------------------------------------------------------------
# Flow
# --------------------------------------------------------------------------

class _FakeSpark:
    stopped = False

    def stop(self):
        _FakeSpark.stopped = True


class _FakeEvaluation:
    cache_dir = None
    spark = _FakeSpark()


class _FakeState:
    def __init__(self, ok):
        self._ok = ok

    def is_completed(self):
        return self._ok


class _FakeFuture:
    def __init__(self, ok):
        self.state = _FakeState(ok)


class _FakeSecret:
    @staticmethod
    def load(name):
        assert name == "hydroforecast-api-key"
        return _FakeSecret()

    def get(self):
        return "secret"


@pytest.fixture
def fake_flow(monkeypatch, tmp_path):
    """Run the flow with the evaluation, API and load faked out."""
    ev = _FakeEvaluation()
    ev.cache_dir = tmp_path
    _FakeSpark.stopped = False
    calls = {"submitted": [], "loads": [], "queried": 0, "fail": set(), "write": True}

    class _FakeFetchTask:
        @staticmethod
        def submit(**kwargs):
            calls["submitted"].append((kwargs["source_id"], kwargs["issued_after"]))
            if calls["write"]:
                (kwargs["cache_dir"] / f"{kwargs['source_id']}.parquet").touch()
            return _FakeFuture(kwargs["source_id"] not in calls["fail"])

    def fake_query(ev, configuration_name):
        calls["queried"] += 1
        assert configuration_name == hf.FORECAST_CONFIGURATION
        return {"folsom_lake": datetime(2026, 12, 17)}

    monkeypatch.setattr(hff, "Secret", _FakeSecret)
    monkeypatch.setattr(hff, "initialize_evaluation", lambda **kwargs: ev)
    monkeypatch.setattr(
        hff, "get_secondary_location_ids",
        lambda ev, prefix: ["canyon_ferry", "folsom_lake", "trinity_lake", "keechelus_reservoir"],
    )
    monkeypatch.setattr(hff, "query_last_reference_times", fake_query)
    monkeypatch.setattr(hff, "fetch_site_forecasts_to_cache", _FakeFetchTask())
    monkeypatch.setattr(hff, "wait", lambda futures: (set(futures), set()))
    monkeypatch.setattr(hff, "load_to_warehouse", lambda **kwargs: calls["loads"].append(kwargs))
    return calls


def test_flow_fetches_every_site_and_appends(fake_flow, tmp_path):
    hff.ingest_hydroforecast_forecasts(temp_dir_path=tmp_path, end_dt="2026-12-17T12:00:00-08:00")

    submitted = dict(fake_flow["submitted"])
    assert set(submitted) == {"canyon_ferry", "folsom_lake", "trinity_lake", "keechelus_reservoir"}
    assert submitted["folsom_lake"] == datetime(2026, 12, 17)
    # end_dt is converted to naive UTC before planning
    assert submitted["canyon_ferry"] == datetime(2026, 12, 17, 20) - timedelta(days=hff.NEW_SITE_LOOKBACK_DAYS)

    assert len(fake_flow["loads"]) == 1
    load = fake_flow["loads"][0]
    assert load["table_name"] == "secondary_timeseries"
    assert load["write_mode"] == "append"
    assert _FakeSpark.stopped


def test_backfill_skips_the_reference_time_query(fake_flow, tmp_path):
    hff.ingest_hydroforecast_forecasts(
        temp_dir_path=tmp_path, end_dt="2026-12-17T00:00:00Z", num_lookback_days=10
    )
    assert fake_flow["queried"] == 0
    assert {start for _, start in fake_flow["submitted"]} == {datetime(2026, 12, 7)}


def test_no_new_forecasts_skips_the_load(fake_flow, tmp_path):
    fake_flow["write"] = False
    hff.ingest_hydroforecast_forecasts(temp_dir_path=tmp_path)
    assert fake_flow["loads"] == []


def test_one_failed_site_still_loads(fake_flow, tmp_path):
    fake_flow["fail"] = {"trinity_lake"}
    hff.ingest_hydroforecast_forecasts(temp_dir_path=tmp_path)
    assert len(fake_flow["loads"]) == 1


def test_too_many_failures_raise_and_stop_spark(fake_flow, tmp_path):
    fake_flow["fail"] = {"trinity_lake", "canyon_ferry"}
    with pytest.raises(RuntimeError, match="2/4"):
        hff.ingest_hydroforecast_forecasts(temp_dir_path=tmp_path)
    assert fake_flow["loads"] == []
    assert _FakeSpark.stopped
