"""Tests for NRCS streamflow forecast and observation processing."""

import importlib.util
from pathlib import Path
from unittest.mock import Mock, patch

import pandas as pd
import pytest

from workflows.ingests import nrcs_streamflow_forecasts_observations as nrcs_flow
from utils import nrcs_utils
from utils.water_supply_utils import seasonal_volumes


def _monthly(values, months=(4, 5, 6, 7), location_id="nrcs-123"):
    return pd.DataFrame(
        {
            "location_id": location_id,
            "unit_name": "m^3",
            "value_time": [pd.Timestamp(2026, month, 1) for month in months],
            "value": values,
            "reference_time": pd.NaT,
            "variable_name": "volume_monthly_sum",
            "configuration_name": "nrcs_adjusted_observed",
        }
    )


def _forecast(variable_name, value, reference_time, member="50", location_id="nrcs-123"):
    start_month = int(variable_name[7:9])
    return {
        "location_id": location_id,
        "unit_name": "m^3",
        "configuration_name": "nrcs_adjusted_forecast",
        "member": member,
        "variable_name": variable_name,
        "reference_time": pd.Timestamp(reference_time),
        "value_time": pd.Timestamp(2026, start_month, 1),
        "value": value,
    }


def _forecast_frame(*records):
    return pd.DataFrame(records)


def _empty_cumsum():
    return pd.DataFrame(
        {
            "variable_name": pd.Series(dtype="object"),
            "value_time": pd.Series(dtype="datetime64[ns]"),
            "value": pd.Series(dtype="float64"),
        }
    )


class TestFetching:
    @pytest.mark.parametrize(
        "start_date,end_date",
        [("2026-03-15", "2026-04-15"), ("2025-10-01", "2026-09-30")],
    )
    def test_forecast_request_uses_exact_publication_window(self, start_date, end_date):
        response = [{
            "stationTriplet": "123:CO:USGS",
            "data": [{
                "elementCode": "SRVO",
                "forecastPeriod": ["04-01", "07-31"],
                "publicationDate": "2026-04-01",
                "forecastValues": {"50": 100},
                "unitCode": "m^3",
            }],
        }]
        with patch.object(
            nrcs_utils.nrcs_api_accessor, "_get", return_value=response
        ) as get:
            result = nrcs_utils.fetch_nrcs_forecasts(
                start_date, end_date, "nrcs-123:CO:USGS"
            )

        assert get.call_count == 1
        endpoint, params = get.call_args.args
        assert endpoint == "forecasts"
        assert params["beginPublicationDate"] == start_date
        assert params["endPublicationDate"] == end_date
        assert result["reference_time"].tolist() == [pd.Timestamp("2026-04-01")]
        assert result["value_time"].tolist() == [pd.Timestamp("2026-04-01")]
        assert result["value"].tolist() == [100]

    @pytest.mark.parametrize(
        "unit_code,value", [("ac_ft", 2), ("kac_ft", 0.002), ("m^3", 2466.96368)]
    )
    def test_forecasts_and_observations_use_consistent_volume_units(self, unit_code, value):
        forecasts = nrcs_utils._forecasts_to_dataframe([{
            "stationTriplet": "123:CO:USGS",
            "data": [{
                "elementCode": "SRVO",
                "forecastPeriod": ["04-01", "07-31"],
                "publicationDate": "2026-04-01",
                "forecastValues": {"50": value},
                "unitCode": unit_code,
            }],
        }])
        observations = nrcs_utils._observed_to_dataframe([{
            "stationTriplet": "123:CO:USGS",
            "data": [{
                "stationElement": {
                    "elementCode": "SRVO",
                    "durationName": "MONTHLY",
                    "storedUnitCode": unit_code,
                },
                "values": [{"year": 2026, "month": 4, "value": value}],
            }],
        }])

        for result in (forecasts, observations):
            assert result["unit_name"].tolist() == ["m^3"]
            assert result["value"].tolist() == pytest.approx([2466.96368], rel=1e-12)
        assert forecasts["configuration_name"].tolist() == ["nrcs_adjusted_forecast"]
        assert observations["configuration_name"].tolist() == ["nrcs_adjusted_observed"]


class TestSeasonalVolumes:
    def test_complete_window_and_running_totals_follow_schema_timestamps(self):
        result = seasonal_volumes(
            _monthly([41_200, 118_600, 96_400, 33_000]),
            ["volume_0407_sum"],
            ["volume_0407_cumsum"],
            2026,
        )

        assert result.set_index("variable_name").loc["volume_0407_sum", "value"] == 289_200
        cumulative = result[result["variable_name"] == "volume_0407_cumsum"]
        assert cumulative["value_time"].tolist() == [
            pd.Timestamp("2026-05-01"),
            pd.Timestamp("2026-06-01"),
            pd.Timestamp("2026-07-01"),
            pd.Timestamp("2026-08-01"),
        ]
        assert cumulative["value"].tolist() == [41_200, 159_800, 256_200, 289_200]

    def test_incomplete_or_null_month_does_not_create_total_or_later_cumsum(self):
        result = seasonal_volumes(
            _monthly([41_200, None, 96_400, 33_000]),
            ["volume_0407_sum"],
            ["volume_0407_cumsum"],
            2026,
        )

        assert "volume_0407_sum" not in result["variable_name"].tolist()
        cumulative = result[result["variable_name"] == "volume_0407_cumsum"]
        assert cumulative["value_time"].tolist() == [pd.Timestamp("2026-05-01")]
        assert cumulative["value"].tolist() == [41_200]

    def test_duplicate_month_observations_are_rejected(self):
        monthly = _monthly([100, 150], months=(4, 4))

        with pytest.raises(ValueError, match="unique, non-null value_time"):
            seasonal_volumes(monthly, ["volume_0407_sum"], [], 2026)

    def test_missing_api_observation_is_omitted_instead_of_written_as_zero(self):
        response = [
            {
                "stationTriplet": "123:CO:USGS",
                "data": [
                    {
                        "stationElement": {
                            "elementCode": "SRVO",
                            "durationName": "MONTHLY",
                            "storedUnitCode": "m^3",
                        },
                        "values": [
                            {"year": 2026, "month": 4, "value": 100},
                            {"year": 2026, "month": 5, "value": None},
                        ],
                    }
                ],
            }
        ]

        result = nrcs_utils._observed_to_dataframe(response)

        assert result["value_time"].tolist() == [pd.Timestamp("2026-04-01")]
        assert result["value"].tolist() == [100]


class TestForecastPeriods:
    def test_full_windows_are_distinct_even_when_published_together(self):
        forecasts = _forecast_frame(
            _forecast("volume_0207_sum", 100, "2026-01-01"),
            _forecast("volume_0407_sum", 80, "2026-01-01"),
        )

        processed = nrcs_utils._process_location_forecasts(
            forecasts, _empty_cumsum()
        )

        assert processed["variable_name"].tolist() == [
            "volume_0207_sum",
            "volume_0407_sum",
        ]
        assert processed["value_time"].tolist() == [
            pd.Timestamp("2026-02-01"),
            pd.Timestamp("2026-04-01"),
        ]

    def test_remainder_forecasts_use_observed_total_at_their_start_date(self):
        monthly = _monthly([22_700, 22_800, 9_200, 7_500])
        cumulative = seasonal_volumes(
            monthly, [], ["volume_0407_cumsum"], 2026
        )
        forecasts = _forecast_frame(
            _forecast("volume_0507_sum", 35_000, "2026-05-01"),
            _forecast("volume_0607_sum", 15_000, "2026-06-01"),
        )

        processed = nrcs_utils._process_location_forecasts(forecasts, cumulative)
        derived = processed[processed["variable_name"] == "volume_0407_sum"]

        assert derived["value_time"].tolist() == [pd.Timestamp("2026-04-01")] * 2
        assert derived["value"].tolist() == [57_700, 60_500]
        assert {"volume_0507_sum", "volume_0607_sum"}.issubset(
            set(processed["variable_name"])
        )

    def test_missing_cumsum_keeps_raw_remainder_without_fabricating_full_window(self):
        forecasts = _forecast_frame(
            _forecast("volume_0507_sum", 35_000, "2026-05-01")
        )
        processed = nrcs_utils._process_location_forecasts(
            forecasts, _empty_cumsum()
        )

        assert processed["variable_name"].tolist() == ["volume_0507_sum"]

    def test_native_full_forecast_wins_over_same_day_reconstruction(self):
        forecasts = _forecast_frame(
            _forecast("volume_0407_sum", 61_000, "2026-05-01"),
            _forecast("volume_0507_sum", 35_000, "2026-05-01"),
        )
        cumulative = pd.DataFrame(
            {
                "variable_name": ["volume_0407_cumsum"],
                "value_time": [pd.Timestamp("2026-05-01")],
                "value": [22_700],
            }
        )
        processed = nrcs_utils._process_location_forecasts(forecasts, cumulative)
        canonical = processed[processed["variable_name"] == "volume_0407_sum"]

        assert canonical["value"].tolist() == [61_000]
        assert "volume_0507_sum" in processed["variable_name"].tolist()

    def test_only_running_total_at_remainder_start_is_used(self):
        forecasts = _forecast_frame(
            _forecast("volume_0507_sum", 35_000, "2026-05-01")
        )
        cumulative = pd.DataFrame(
            {
                "variable_name": ["volume_0407_cumsum", "volume_0407_cumsum"],
                "value_time": [
                    pd.Timestamp("2026-05-01"),
                    pd.Timestamp("2026-06-01"),
                ],
                "value": [22_700, 45_500],
            }
        )
        processed = nrcs_utils._process_location_forecasts(forecasts, cumulative)

        assert processed.loc[
            processed["variable_name"] == "volume_0407_sum", "value"
        ].tolist() == [57_700]

    def test_late_remainder_forecast_does_not_double_count_its_own_months(self):
        cumulative = seasonal_volumes(
            _monthly([10, 20, 30, 40]), [], ["volume_0407_cumsum"], 2026
        )
        forecasts = _forecast_frame(
            _forecast("volume_0607_sum", 5, "2026-07-15")
        )

        processed = nrcs_utils._process_location_forecasts(forecasts, cumulative)

        assert processed.loc[
            processed["variable_name"] == "volume_0407_sum", "value"
        ].tolist() == [35]

    def test_remainder_forecast_before_its_start_month_is_not_reconstructed(self):
        cumulative = seasonal_volumes(
            _monthly([10, 20, 30, 40]), [], ["volume_0407_cumsum"], 2026
        )
        forecasts = _forecast_frame(
            _forecast("volume_0507_sum", 5, "2026-04-15")
        )

        processed = nrcs_utils._process_location_forecasts(forecasts, cumulative)

        assert processed["variable_name"].tolist() == ["volume_0507_sum"]

    def test_latest_revision_is_selected_per_publication_and_period(self):
        items = [
            {
                "elementCode": "SRVO",
                "forecastPeriod": ["04-01", "07-31"],
                "publicationDate": "2026-04-01T05:00",
                "issueDate": "2026-04-01T06:00",
                "forecastValues": {"50": 100},
                "unitCode": "m^3",
            },
            {
                "elementCode": "SRVO",
                "forecastPeriod": ["04-01", "07-31"],
                "publicationDate": "2026-04-01T05:00",
                "issueDate": "2026-04-01T08:00",
                "forecastValues": {"50": 110},
                "unitCode": "m^3",
            },
            {
                "elementCode": "SRVO",
                "forecastPeriod": ["04-01", "07-31"],
                "publicationDate": "2026-04-02T23:00-07:00",
                "issueDate": "2026-04-02T06:00",
                "forecastValues": {"50": 120},
                "unitCode": "m^3",
            },
        ]

        latest = nrcs_utils._latest_forecast_revisions(items)
        formatted = nrcs_utils._forecasts_to_dataframe(
            [{"stationTriplet": "123:CO:USGS", "data": items}]
        )

        assert [item["forecastValues"]["50"] for item in latest] == [110, 120]
        assert formatted["reference_time"].tolist() == [
            pd.Timestamp("2026-04-01"),
            pd.Timestamp("2026-04-02"),
        ]


class TestIndependentDataAvailability:
    def test_forecast_only_and_observation_only_locations_are_processed(self):
        observations = _monthly(
            [100], months=(4,), location_id="nrcs-001:CO:USGS"
        )
        forecast = _forecast_frame(
            _forecast(
                "volume_0407_sum",
                250,
                "2026-03-01",
                location_id="nrcs-002:CO:USGS",
            )
        )

        with (
            patch.object(nrcs_flow, "get_run_logger", return_value=Mock()),
            patch.object(
                nrcs_utils, "fetch_nrcs_observations", return_value=observations
            ) as fetch_observations,
            patch.object(
                nrcs_utils, "fetch_nrcs_forecasts", return_value=forecast
            ) as fetch_forecasts,
        ):
            obs_result, forecast_result = nrcs_flow._process_water_year(
                ["001:CO:USGS"], ["002:CO:USGS"], 2026
            )

        fetch_observations.assert_called_once_with(
            start_date="2025-10-01",
            end_date="2026-09-30",
            location_ids="001:CO:USGS",
        )
        fetch_forecasts.assert_called_once_with(
            start_date="2025-10-01",
            end_date="2026-09-30",
            location_ids="002:CO:USGS",
        )
        assert "volume_monthly_sum" in obs_result["variable_name"].tolist()
        assert forecast_result["variable_name"].tolist() == ["volume_0407_sum"]


def test_local_warehouse_variable_mapping_matches_workflow_mapping():
    path = (
        Path(__file__).resolve().parents[3]
        / "warehouse" / "local" / "utils" / "nrcs_utils.py"
    )
    spec = importlib.util.spec_from_file_location("local_nrcs_utils", path)
    local_utils = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(local_utils)

    assert local_utils.NRCS_VARIABLE_MAPPING == nrcs_utils.NRCS_VARIABLE_MAPPING
