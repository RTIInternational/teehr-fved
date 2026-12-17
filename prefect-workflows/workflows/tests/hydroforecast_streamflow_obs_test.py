import logging
from datetime import datetime

import pandas as pd
import pytest

pytest.importorskip("teehr")

import hydroforecast_streamflow_obs as hfo  # noqa: E402
from utils import hydroforecast_utils as hf  # noqa: E402

FOLSOM = hf.ObservationSource("ca-dwr", "inflow", "observed_clean")
ANIMAS = hf.ObservationSource("usgs", "discharge", None)
KLAMATH = hf.ObservationSource(None, None, None)


# --------------------------------------------------------------------------
# Site planning
# --------------------------------------------------------------------------

def test_plan_sites_splits_fetch_no_source_and_missing():
    sources = {
        "bureau-of-reclamation-folsom-lake": FOLSOM,
        "bureau-of-reclamation-upper-klamath-lake-at-klamath-falls": KLAMATH,
    }
    to_fetch, no_source, missing = hfo.plan_sites(
        ["folsom_lake", "upper_klamath_lake_at_klamath_falls", "new_site"], sources
    )
    assert to_fetch == {"folsom_lake": FOLSOM}
    assert no_source == ["upper_klamath_lake_at_klamath_falls"]
    assert missing == ["new_site"]


# --------------------------------------------------------------------------
# Per-site fetch
# --------------------------------------------------------------------------

HOURS = [f"2026-12-10T{h:02d}:00:00+00:00" for h in range(4)]


class _FakeClient:
    def __init__(self, data):
        self.data = data
        self.calls = []

    def fetch_observations(self, site_id, source, columns, start, end):
        self.calls.append((site_id, source, columns, start, end))
        return [{"timestamps": HOURS, "data": self.data, "variables": {}}]


@pytest.fixture
def plain_logger(monkeypatch):
    monkeypatch.setattr(hfo, "get_run_logger", lambda: logging.getLogger("test"))


def _fetch(client, source_id, source, cache_dir):
    return hfo.fetch_site_observations_to_cache.fn(
        client=client,
        source_id=source_id,
        source=source,
        start=datetime(2026, 12, 10),
        end=datetime(2026, 12, 11),
        cache_dir=cache_dir,
    )


def test_site_fetch_caches_raw_and_clean(tmp_path, plain_logger):
    client = _FakeClient({
        "inflow": [1.0, 2.0, None, 4.0],
        "outflow": [9.0, 9.0, 9.0, 9.0],
        "observed_clean": [1.5, 2.5, 3.5, 4.5],
    })
    rows = _fetch(client, "folsom_lake", FOLSOM, tmp_path)

    assert rows == 7
    assert client.calls[0][:3] == (
        "bureau-of-reclamation-folsom-lake", "ca-dwr", ["inflow", "observed_clean"]
    )
    raw = pd.read_parquet(tmp_path / f"folsom_lake_{hf.RAW_CONFIGURATION}.parquet")
    clean = pd.read_parquet(tmp_path / f"folsom_lake_{hf.CLEAN_CONFIGURATION}.parquet")
    assert raw["value"].tolist() == [1.0, 2.0, 4.0]
    assert set(raw["configuration_name"]) == {hf.RAW_CONFIGURATION}
    assert set(raw["location_id"]) == {"hf-folsom_lake"}
    assert set(raw["variable_name"]) == {hf.HOURLY_VARIABLE}
    assert len(clean) == 4
    assert set(clean["configuration_name"]) == {hf.CLEAN_CONFIGURATION}


def test_site_without_a_clean_column_caches_raw_only(tmp_path, plain_logger):
    client = _FakeClient({"discharge": [1.0, 2.0, 3.0, 4.0]})
    rows = _fetch(client, "animas_river_at_durango_co_13070", ANIMAS, tmp_path)

    assert rows == 4
    assert client.calls[0][2] == ["discharge"]
    assert [f.name for f in tmp_path.glob("*.parquet")] == [
        f"animas_river_at_durango_co_13070_{hf.RAW_CONFIGURATION}.parquet"
    ]


def test_single_value_series_is_skipped_not_failed(tmp_path, plain_logger):
    client = _FakeClient({
        "inflow": [None, None, 3.0, None],
        "observed_clean": [1.5, 2.5, 3.5, 4.5],
    })
    rows = _fetch(client, "folsom_lake", FOLSOM, tmp_path)

    assert rows == 4
    assert [f.name for f in tmp_path.glob("*.parquet")] == [
        f"folsom_lake_{hf.CLEAN_CONFIGURATION}.parquet"
    ]


def test_empty_series_writes_nothing(tmp_path, plain_logger):
    client = _FakeClient({"discharge": [None] * 4})
    assert _fetch(client, "animas_river_at_durango_co_13070", ANIMAS, tmp_path) == 0
    assert list(tmp_path.glob("*.parquet")) == []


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


SOURCES = {
    "bureau-of-reclamation-folsom-lake": FOLSOM,
    "bureau-of-reclamation-trinity-lake": FOLSOM,
    "bureau-of-reclamation-animas-river-at-durango-co-13070": ANIMAS,
    "bureau-of-reclamation-keechelus-reservoir": FOLSOM,
    "bureau-of-reclamation-upper-klamath-lake-at-klamath-falls": KLAMATH,
}


@pytest.fixture
def fake_flow(monkeypatch, tmp_path):
    """Run the flow with the evaluation, API and load faked out."""
    ev = _FakeEvaluation()
    ev.cache_dir = tmp_path
    _FakeSpark.stopped = False
    calls = {
        "submitted": [], "loads": [], "fail": set(),
        "sites": [
            "animas_river_at_durango_co_13070", "folsom_lake", "keechelus_reservoir",
            "trinity_lake", "upper_klamath_lake_at_klamath_falls",
        ],
    }

    class _FakeFetchTask:
        @staticmethod
        def submit(**kwargs):
            calls["submitted"].append(kwargs)
            (kwargs["cache_dir"] / f"{kwargs['source_id']}.parquet").touch()
            return _FakeFuture(kwargs["source_id"] not in calls["fail"])

    monkeypatch.setattr(hfo, "Secret", _FakeSecret)
    monkeypatch.setattr(hfo, "initialize_evaluation", lambda **kwargs: ev)
    monkeypatch.setattr(hfo, "get_primary_location_ids", lambda ev, prefix: calls["sites"])
    monkeypatch.setattr(hf, "load_observation_sources", lambda: SOURCES)
    monkeypatch.setattr(hfo, "fetch_site_observations_to_cache", _FakeFetchTask())
    monkeypatch.setattr(hfo, "wait", lambda futures: (set(futures), set()))
    monkeypatch.setattr(hfo, "load_to_warehouse", lambda **kwargs: calls["loads"].append(kwargs))
    return calls


def test_flow_fetches_sites_with_sources_and_upserts(fake_flow, tmp_path):
    hfo.ingest_hydroforecast_obs(temp_dir_path=tmp_path, end_dt="2026-12-17T00:00:00Z")

    submitted = {call["source_id"]: call for call in fake_flow["submitted"]}
    # Upper Klamath has no source and is skipped
    assert set(submitted) == {
        "animas_river_at_durango_co_13070", "folsom_lake", "keechelus_reservoir", "trinity_lake",
    }
    assert submitted["animas_river_at_durango_co_13070"]["source"] == ANIMAS
    assert submitted["folsom_lake"]["start"] == datetime(2026, 12, 3)
    assert submitted["folsom_lake"]["end"] == datetime(2026, 12, 17)

    assert len(fake_flow["loads"]) == 1
    assert fake_flow["loads"][0]["table_name"] == "primary_timeseries"
    assert fake_flow["loads"][0]["write_mode"] == "upsert"
    assert _FakeSpark.stopped


def test_lookback_sets_the_window(fake_flow, tmp_path):
    hfo.ingest_hydroforecast_obs(
        temp_dir_path=tmp_path, end_dt="2026-12-17T00:00:00Z", num_lookback_days=365
    )
    assert {call["start"] for call in fake_flow["submitted"]} == {datetime(2025, 12, 17)}


def test_site_missing_from_the_reference_csv_fails_after_loading(fake_flow, tmp_path):
    fake_flow["sites"] = fake_flow["sites"] + ["brand_new_site"]
    with pytest.raises(RuntimeError, match="brand_new_site"):
        hfo.ingest_hydroforecast_obs(temp_dir_path=tmp_path)
    # the other sites were still loaded
    assert len(fake_flow["loads"]) == 1
    assert _FakeSpark.stopped


def test_too_many_failures_raise_without_loading(fake_flow, tmp_path):
    fake_flow["fail"] = {"folsom_lake", "trinity_lake"}
    with pytest.raises(RuntimeError, match="2/4"):
        hfo.ingest_hydroforecast_obs(temp_dir_path=tmp_path)
    assert fake_flow["loads"] == []
