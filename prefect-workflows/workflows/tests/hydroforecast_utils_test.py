from datetime import datetime, timedelta
from pathlib import Path

import pandas as pd
import pytest

from utils import hydroforecast_utils as hf

_REPO = Path(__file__).resolve().parents[3]
_ALIASES_CSV = _REPO / "warehouse" / "local" / "locations" / "aliases.csv"
_CROSSWALK_CSV = _REPO / "warehouse" / "local" / "locations" / "crosswalk.csv"


# Shaped like real responses, trimmed to a few times
def _forecast(issue_time, init_time, valid_times, scale=1.0):
    n = len(valid_times)
    return {
        "issueTime": issue_time,
        "initializationTime": init_time,
        "validTimes": valid_times,
        "data": {
            column: [scale * (i + 1) for i in range(n)]
            for column in hf.FORECAST_MEMBERS
        },
    }


HOURLY_FORECAST = _forecast(
    "2026-12-14T16:20:12-08:00",
    "2026-12-14T04:00:00-08:00",
    [f"2026-12-14T{h:02d}:00:00-08:00" for h in range(4, 24)],
)

DAILY_FORECAST = _forecast(
    "2026-12-15T03:56:22-07:00",
    "2026-12-14T17:00:00-07:00",
    [f"2026-12-{d}T17:00:00-07:00" for d in range(14, 18)],
)


def _obs_result(timestamps, data):
    return {
        "timestamps": timestamps,
        "data": data,
        "variables": {k: {"unit": "m³/s"} for k in data},
    }


# --------------------------------------------------------------------------
# IDs and the reference CSV
# --------------------------------------------------------------------------

def test_site_and_location_ids_round_trip():
    site_id = "bureau-of-reclamation-yakima-river-near-parker-wa"
    location_id = hf.location_id_from_site_id(site_id)
    assert location_id == "hf-yakima_river_near_parker_wa"
    assert hf.site_id_from_source_id(location_id.split("-", 1)[1]) == site_id


def test_location_id_rejects_unknown_prefix():
    with pytest.raises(ValueError):
        hf.location_id_from_site_id("someone-else-folsom-lake")


def test_reference_csv_parses_and_normalizes_missing_markers():
    sources = hf.load_observation_sources()

    assert sources["bureau-of-reclamation-folsom-lake"] == hf.ObservationSource(
        "ca-dwr", "inflow", "observed_clean"
    )
    # usgs sites have no cleaned series
    assert sources["bureau-of-reclamation-animas-river-at-durango-co-13070"].clean_column is None
    # no gauged inflow
    klamath = sources["bureau-of-reclamation-upper-klamath-lake-at-klamath-falls"]
    assert klamath == hf.ObservationSource(None, None, None)
    # rows for sites not yet set up are skipped
    assert all(site.startswith(hf.SITE_ID_PREFIX) for site in sources)


def test_reference_csv_rejects_source_without_columns(tmp_path):
    path = tmp_path / "ref.csv"
    path.write_text(
        "hydroforecast_site_id,api_observation_source,api_column_raw,api_column_cleaned\n"
        "bureau-of-reclamation-x,usgs,n/a,\n"
    )
    with pytest.raises(ValueError, match="no raw or cleaned column"):
        hf.load_observation_sources(path)


@pytest.mark.parametrize("csv_path, column", [
    (_ALIASES_CSV, "location_id_alias"),
    (_CROSSWALK_CSV, "secondary_location_id"),
])
def test_every_hf_location_has_a_reference_row(csv_path, column):
    if not csv_path.exists():
        pytest.skip(f"{csv_path} not present")
    ids = pd.read_csv(csv_path)[column]
    source_ids = ids[ids.str.startswith("hf-")].str.split("-", n=1).str[1]
    assert not source_ids.empty

    sources = hf.load_observation_sources()
    missing = [s for s in source_ids if hf.site_id_from_source_id(s) not in sources]
    assert missing == []


# --------------------------------------------------------------------------
# Time steps
# --------------------------------------------------------------------------

def test_infer_hourly():
    times = pd.date_range("2026-12-01", periods=5, freq="h")
    assert hf.infer_variable_name(times) == hf.HOURLY_VARIABLE


def test_infer_daily_across_dst_and_gaps():
    # Local midnights in Pacific time across the November DST change, with a gap
    local = ["2026-10-30", "2026-10-31", "2026-11-01", "2026-11-02", "2026-11-05"]
    times = to_utc_naive(pd.DatetimeIndex(local).tz_localize("America/Los_Angeles"))
    assert hf.infer_variable_name(times) == hf.DAILY_VARIABLE


def test_infer_rejects_single_time_and_odd_steps():
    with pytest.raises(hf.InsufficientDataError):
        hf.infer_variable_name(pd.DatetimeIndex(["2026-12-01"]))
    with pytest.raises(ValueError, match="6"):
        hf.infer_variable_name(pd.date_range("2026-12-01", periods=4, freq="6h"))


def to_utc_naive(index):
    return index.tz_convert("UTC").tz_localize(None)


# --------------------------------------------------------------------------
# Forecasts
# --------------------------------------------------------------------------

def test_hourly_forecast_rows():
    df = hf.forecasts_to_dataframe([HOURLY_FORECAST], "hf-folsom_lake")

    # reference_time is the initialization time (04:00 local), not the issue time
    reference_time = pd.Timestamp("2026-12-14T12:00")
    assert (df["reference_time"] == reference_time).all()
    # every valid time is kept, including those before the issue time (00:20 UTC)
    assert df["value_time"].min() == reference_time
    assert df["value_time"].max() == pd.Timestamp("2026-12-15T07:00")
    assert set(df["member"]) == set(hf.FORECAST_MEMBERS.values())
    assert len(df) == 20 * len(hf.FORECAST_MEMBERS)
    assert (df["variable_name"] == hf.HOURLY_VARIABLE).all()
    assert (df["configuration_name"] == hf.FORECAST_CONFIGURATION).all()
    assert (df["unit_name"] == "m^3/s").all()
    assert (df["location_id"] == "hf-folsom_lake").all()

    # 01:00 UTC is 17:00 local, the 14th valid time, so its value is 14
    first = df[(df["member"] == "q0.5") & (df["value_time"] == pd.Timestamp("2026-12-15T01:00"))]
    assert first["value"].tolist() == [14.0]


def test_daily_forecast_rows():
    df = hf.forecasts_to_dataframe([DAILY_FORECAST], "hf-canyon_ferry")

    assert (df["variable_name"] == hf.DAILY_VARIABLE).all()
    assert (df["reference_time"] == pd.Timestamp("2026-12-15")).all()
    assert sorted(df["value_time"].unique()) == [
        pd.Timestamp("2026-12-15"), pd.Timestamp("2026-12-16"),
        pd.Timestamp("2026-12-17"), pd.Timestamp("2026-12-18"),
    ]


def test_forecast_drops_missing_values_and_keeps_negatives():
    forecast = _forecast(
        "2026-12-14T16:20:12-08:00",
        "2026-12-14T16:00:00-08:00",
        [f"2026-12-14T{h:02d}:00:00-08:00" for h in range(17, 21)],
    )
    forecast["data"]["discharge_mean"] = [-1.5, None, 2.0, 3.0]
    df = hf.forecasts_to_dataframe([forecast], "hf-ruedi_reservoir_at_fryingpan_river")

    mean = df[df["member"] == "mean"]
    assert mean["value"].tolist() == [-1.5, 2.0, 3.0]


def test_forecast_missing_member_column_raises():
    forecast = _forecast(
        "2026-12-14T16:20:12-08:00", "2026-12-14T04:00:00-08:00",
        ["2026-12-14T17:00:00-08:00", "2026-12-14T18:00:00-08:00"],
    )
    del forecast["data"]["discharge_q0.5"]
    with pytest.raises(ValueError, match="discharge_q0.5"):
        hf.forecasts_to_dataframe([forecast], "hf-folsom_lake")


def test_no_forecasts_gives_empty_frame():
    df = hf.forecasts_to_dataframe([], "hf-folsom_lake")
    assert df.empty
    assert "member" in df.columns


# --------------------------------------------------------------------------
# Observations
# --------------------------------------------------------------------------

def test_daily_observations_raw_and_clean():
    result = _obs_result(
        ["2026-12-08T00:00:00-08:00", "2026-12-09T00:00:00-08:00", "2026-12-10T00:00:00-08:00"],
        {"natural_flow": [20.5, None, 22.5], "observed_clean": [20.5, 31.6, 22.5]},
    )
    raw = hf.observations_to_dataframe([result], "hf-keechelus_reservoir", "natural_flow", hf.RAW_CONFIGURATION)
    clean = hf.observations_to_dataframe([result], "hf-keechelus_reservoir", "observed_clean", hf.CLEAN_CONFIGURATION)

    assert raw["value_time"].tolist() == [pd.Timestamp("2026-12-08T08:00"), pd.Timestamp("2026-12-10T08:00")]
    assert raw["value"].tolist() == [20.5, 22.5]
    assert (raw["configuration_name"] == hf.RAW_CONFIGURATION).all()
    assert (raw["variable_name"] == hf.DAILY_VARIABLE).all()
    assert len(clean) == 3
    assert (clean["configuration_name"] == hf.CLEAN_CONFIGURATION).all()
    assert "reference_time" not in raw.columns


def test_observation_step_ignores_null_rows_on_a_mixed_grid():
    # An hourly grid where only the daily values are filled in
    timestamps = [
        t.isoformat() for t in pd.date_range("2026-12-01", periods=73, freq="h", tz="UTC")
    ]
    values = [10.0 if i % 24 == 0 else None for i in range(73)]
    result = _obs_result(timestamps, {"flow": values})

    df = hf.observations_to_dataframe([result], "hf-ruedi_reservoir_at_fryingpan_river", "flow", hf.RAW_CONFIGURATION)
    assert len(df) == 4
    assert (df["variable_name"] == hf.DAILY_VARIABLE).all()


def test_sparse_daily_observations_are_daily():
    result = _obs_result(
        ["2026-12-01T00:00:00-07:00", "2026-12-04T00:00:00-07:00", "2026-12-09T00:00:00-07:00"],
        {"natural_flow": [4.0, 5.0, 6.0]},
    )
    df = hf.observations_to_dataframe([result], "hf-owyhee_reservoir", "natural_flow", hf.RAW_CONFIGURATION)
    assert (df["variable_name"] == hf.DAILY_VARIABLE).all()


def test_single_observation_raises_insufficient_data():
    result = _obs_result(
        ["2026-12-01T00:00:00-07:00", "2026-12-02T00:00:00-07:00"],
        {"natural_flow": [None, 5.0]},
    )
    with pytest.raises(hf.InsufficientDataError):
        hf.observations_to_dataframe([result], "hf-owyhee_reservoir", "natural_flow", hf.RAW_CONFIGURATION)


def test_observations_across_chunks_are_deduplicated():
    first = _obs_result(
        ["2026-12-10T00:00:00+00:00", "2026-12-10T01:00:00+00:00"], {"inflow": [1.0, 2.0]}
    )
    second = _obs_result(
        ["2026-12-10T01:00:00+00:00", "2026-12-10T02:00:00+00:00"], {"inflow": [2.5, 3.0]}
    )
    df = hf.observations_to_dataframe([first, second], "hf-folsom_lake", "inflow", hf.RAW_CONFIGURATION)
    assert df["value"].tolist() == [1.0, 2.5, 3.0]


def test_observations_missing_column_raises():
    result = _obs_result(["2026-12-10T00:00:00+00:00"], {"inflow": [1.0]})
    with pytest.raises(ValueError, match="natural_flow"):
        hf.observations_to_dataframe([result], "hf-folsom_lake", "natural_flow", hf.RAW_CONFIGURATION)


def test_all_missing_observations_give_empty_frame():
    result = _obs_result(["2026-12-10T00:00:00+00:00"], {"inflow": [None]})
    df = hf.observations_to_dataframe([result], "hf-folsom_lake", "inflow", hf.RAW_CONFIGURATION)
    assert df.empty


# --------------------------------------------------------------------------
# Client
# --------------------------------------------------------------------------

class _FakeResponse:
    def __init__(self, status_code, payload):
        self.status_code = status_code
        self._payload = payload
        self.text = str(payload)

    def json(self):
        return self._payload


class _FakeSession:
    def __init__(self, responses):
        self.headers = {}
        self.posts = []
        self._responses = list(responses)

    def mount(self, prefix, adapter):
        pass

    def post(self, url, json, timeout):
        self.posts.append((url, json))
        return self._responses.pop(0)


def _client(responses):
    session = _FakeSession(responses)
    return hf.HydroForecastClient("secret", min_interval=0, session=session), session


def test_client_sets_auth_and_user_agent():
    _, session = _client([])
    assert session.headers["Authorization"] == "secret"
    assert session.headers["User-Agent"] == hf.USER_AGENT


def test_fetch_forecasts_chunks_the_issue_window():
    ok = _FakeResponse(200, {"data": [{"forecasts": [HOURLY_FORECAST], "variables": {}}]})
    client, session = _client([ok, ok])

    forecasts = client.fetch_forecasts(
        "bureau-of-reclamation-folsom-lake",
        datetime(2026, 12, 1), datetime(2026, 12, 10),
        chunk=timedelta(days=7),
    )
    assert len(forecasts) == 2
    queries = [body["queries"][0] for _, body in session.posts]
    assert session.posts[0][0].endswith("/forecasts")
    assert [(q["issueTimeAfterDate"], q["issueTimeEndDate"]) for q in queries] == [
        ("2026-12-01T00:00:00+00:00", "2026-12-08T00:00:00+00:00"),
        ("2026-12-08T00:00:00+00:00", "2026-12-10T00:00:00+00:00"),
    ]
    assert queries[0]["source"] == hf.FORECAST_SOURCE
    assert queries[0]["unitSystem"] == "Metric"
    assert queries[0]["columns"] == list(hf.FORECAST_MEMBERS)


def test_fetch_observations_converts_offsets_to_utc():
    ok = _FakeResponse(200, {"data": [_obs_result([], {"inflow": []})]})
    client, session = _client([ok])

    client.fetch_observations(
        "bureau-of-reclamation-folsom-lake", "ca-dwr", ["inflow"],
        pd.Timestamp("2026-12-01T00:00-08:00"), pd.Timestamp("2026-12-02T00:00-08:00"),
    )
    query = session.posts[0][1]["queries"][0]
    assert session.posts[0][0].endswith("/observations")
    assert query["startDate"] == "2026-12-01T08:00:00+00:00"
    assert query["endDate"] == "2026-12-02T08:00:00+00:00"
    assert query["source"] == "ca-dwr"


def test_error_status_raises_with_api_message():
    client, _ = _client([_FakeResponse(404, {"error": "Source not available at site"})])
    with pytest.raises(hf.HydroForecastAPIError) as err:
        client.query("observations", {"siteId": "x"})
    assert err.value.status_code == 404
    assert "not available" in err.value.message


def test_unexpected_unit_raises():
    payload = _obs_result(["2026-12-10T00:00:00+00:00"], {"inflow": [1.0]})
    payload["variables"]["inflow"]["unit"] = "ft³/s"
    client, _ = _client([_FakeResponse(200, {"data": [payload]})])
    with pytest.raises(ValueError, match="ft³/s"):
        client.fetch_observations(
            "bureau-of-reclamation-folsom-lake", "ca-dwr", ["inflow"],
            datetime(2026, 12, 1), datetime(2026, 12, 2),
        )


def test_requests_are_spaced_out(monkeypatch):
    clock = {"now": 100.0}
    sleeps = []
    monkeypatch.setattr(hf.time, "monotonic", lambda: clock["now"])
    monkeypatch.setattr(hf.time, "sleep", lambda s: sleeps.append(s))

    client = hf.HydroForecastClient("secret", min_interval=0.5, session=_FakeSession([]))
    client._wait_turn()
    clock["now"] += 0.2
    client._wait_turn()
    assert sleeps == [pytest.approx(0.3)]
