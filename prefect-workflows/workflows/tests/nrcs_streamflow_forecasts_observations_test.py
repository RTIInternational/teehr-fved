"""Tests for NRCS streamflow forecasts and observations ingest workflow."""

import pandas as pd
import pytest
from unittest.mock import patch, MagicMock

from workflows.ingests.utils import nrcs_utils
from workflows.ingests.utils.water_supply_utils import seasonal_volumes


class TestRunningTotals:
    """Test cumulative sum (running totals) from monthly volumes."""

    def test_seasonal_volumes_window_totals_complete(self):
        """Window total written only when all months present, at window start."""
        monthly_df = pd.DataFrame({
            'location_id': ['nrcs-123', 'nrcs-123', 'nrcs-123', 'nrcs-123'],
            'unit_name': ['AF', 'AF', 'AF', 'AF'],
            'value_time': [
                pd.Timestamp('2024-04-01'),
                pd.Timestamp('2024-05-01'),
                pd.Timestamp('2024-06-01'),
                pd.Timestamp('2024-07-01'),
            ],
            'value': [100.0, 150.0, 200.0, 250.0],
        })

        result = seasonal_volumes(
            monthly_df=monthly_df,
            variable_names=['volume_0407_sum'],
            cumsum_variable_names=['volume_0407_cumsum'],
            water_year=2024,
        )

        # Should have window total (Apr-Jul) + 4 running totals (Apr-Jul)
        sum_rows = result[result['variable_name'] == 'volume_0407_sum']
        assert len(sum_rows) == 1
        assert sum_rows.iloc[0]['value_time'] == pd.Timestamp('2024-04-01')
        assert sum_rows.iloc[0]['value'] == 700.0  # 100 + 150 + 200 + 250

    def test_seasonal_volumes_window_total_incomplete(self):
        """Window total NOT written when any month missing."""
        monthly_df = pd.DataFrame({
            'location_id': ['nrcs-123', 'nrcs-123', 'nrcs-123'],
            'unit_name': ['AF', 'AF', 'AF'],
            'value_time': [
                pd.Timestamp('2024-04-01'),
                pd.Timestamp('2024-05-01'),
                # Missing June and July
                pd.Timestamp('2024-07-01'),
            ],
            'value': [100.0, 150.0, 250.0],
        })

        result = seasonal_volumes(
            monthly_df=monthly_df,
            variable_names=['volume_0407_sum'],
            cumsum_variable_names=[],
            water_year=2024,
        )

        # Should have NO window total (incomplete)
        sum_rows = result[result['variable_name'] == 'volume_0407_sum']
        assert len(sum_rows) == 0

    def test_seasonal_volumes_running_totals(self):
        """Running totals stamped at next month start."""
        monthly_df = pd.DataFrame({
            'location_id': ['nrcs-123', 'nrcs-123', 'nrcs-123'],
            'unit_name': ['AF', 'AF', 'AF'],
            'value_time': [
                pd.Timestamp('2024-04-01'),
                pd.Timestamp('2024-05-01'),
                pd.Timestamp('2024-06-01'),
            ],
            'value': [100.0, 150.0, 200.0],
        })

        result = seasonal_volumes(
            monthly_df=monthly_df,
            variable_names=[],
            cumsum_variable_names=['volume_0406_cumsum'],
            water_year=2024,
        )

        cumsum_rows = result[result['variable_name'] == 'volume_0406_cumsum']
        assert len(cumsum_rows) == 3

        # Running total at May start (100), Jun start (250), Jul start (450)
        values_by_time = dict(zip(cumsum_rows['value_time'], cumsum_rows['value']))
        assert values_by_time[pd.Timestamp('2024-05-01')] == 100.0
        assert values_by_time[pd.Timestamp('2024-06-01')] == 250.0
        assert values_by_time[pd.Timestamp('2024-07-01')] == 450.0


class TestCaseCReconstruction:
    """Test Case C truncated period reconstruction."""

    def test_case_c_reconstruction_with_cumsum(self):
        """Truncated forecast reconstructed with previous month cumsum."""
        # Forecast starts in May (truncated version of Apr-Jul)
        forecast_df = pd.DataFrame({
            'location_id': ['nrcs-123'],
            'variable_name': ['volume_0507_sum'],
            'value': [1000.0],
            'reference_time': [pd.Timestamp('2024-05-01')],
            'value_time': [pd.Timestamp('2024-05-01')],
            'member': ['1'],
            'configuration_name': ['nrcs_adjusted_forecast'],
            'unit_name': ['AF'],
        })

        # April cumsum already observed
        cumsum_df = pd.DataFrame({
            'location_id': ['nrcs-123'],
            'variable_name': ['volume_0407_cumsum'],
            'value': [500.0],  # April total
            'value_time': [pd.Timestamp('2024-05-01')],
            'unit_name': ['AF'],
            'reference_time': [pd.NaT],
            'configuration_name': ['nrcs_adjusted_observed'],
            'member': [None],
        })

        result = nrcs_utils._process_location_forecasts(
            location_forecasts_df=forecast_df,
            location_cumsum_df=cumsum_df,
            periods=[(4, 7)],  # Full Apr-Jul period
            location_id='nrcs-123',
        )

        # Should be retagged to volume_0407_sum
        assert result['variable_name'].iloc[0] == 'volume_0407_sum'
        # Reconstructed: April cumsum (500) + May-Jul forecast (1000) = 1500
        assert result['value'].iloc[0] == 1500.0
        # value_time adjusted to Apr start (window start)
        assert result['value_time'].iloc[0] == pd.Timestamp('2024-04-01')

    def test_case_c_reconstruction_no_cumsum_fallback(self):
        """Truncated forecast uses value directly if no cumsum available."""
        forecast_df = pd.DataFrame({
            'location_id': ['nrcs-123'],
            'variable_name': ['volume_0507_sum'],
            'value': [1000.0],
            'reference_time': [pd.Timestamp('2024-05-01')],
            'value_time': [pd.Timestamp('2024-05-01')],
            'member': ['1'],
            'configuration_name': ['nrcs_adjusted_forecast'],
            'unit_name': ['AF'],
        })

        cumsum_df = pd.DataFrame(columns=forecast_df.columns)  # Empty

        result = nrcs_utils._process_location_forecasts(
            location_forecasts_df=forecast_df,
            location_cumsum_df=cumsum_df,
            periods=[(4, 7)],
            location_id='nrcs-123',
        )

        # Fallback: use forecast value directly
        assert result['value'].iloc[0] == 1000.0

    def test_full_period_passthrough(self):
        """Full period forecast kept as-is (no reconstruction)."""
        forecast_df = pd.DataFrame({
            'location_id': ['nrcs-123'],
            'variable_name': ['volume_0407_sum'],
            'value': [1500.0],
            'reference_time': [pd.Timestamp('2024-04-01')],
            'value_time': [pd.Timestamp('2024-04-01')],
            'member': ['1'],
            'configuration_name': ['nrcs_adjusted_forecast'],
            'unit_name': ['AF'],
        })

        result = nrcs_utils._process_location_forecasts(
            location_forecasts_df=forecast_df,
            location_cumsum_df=pd.DataFrame(columns=forecast_df.columns),
            periods=[(4, 7)],
            location_id='nrcs-123',
        )

        # Full period: variable unchanged, value unchanged
        assert result['variable_name'].iloc[0] == 'volume_0407_sum'
        assert result['value'].iloc[0] == 1500.0
        assert result['value_time'].iloc[0] == pd.Timestamp('2024-04-01')


class TestTimezoneConversion:
    """Test UTC timezone conversion for publication dates."""

    def test_convert_publication_time_to_utc_with_timezone(self):
        """Publication time converted from local to UTC using station timezone."""
        # Clear cache before test
        nrcs_utils._STATION_TIMEZONE_CACHE.clear()
        
        # Mock API to return timezone -7 (MST)
        with patch('workflows.ingests.utils.nrcs_utils.nrcs_api_accessor._get_stations') as mock_get:
            mock_get.return_value = [{'dataTimeZone': -7.0}]
            
            # Local time: April 1, 05:00 (MST)
            result = nrcs_utils._convert_publication_time_to_utc(
                '2024-04-01T05:00',
                '09361500:CO:USGS',
            )
            
            # Should be April 1, 12:00 UTC (5am MST + 7 hours = 12pm UTC)
            assert result == pd.Timestamp('2024-04-01 12:00:00', tz='UTC')

    def test_convert_publication_time_to_utc_caching(self):
        """Station timezone lookups are cached to minimize API calls."""
        nrcs_utils._STATION_TIMEZONE_CACHE.clear()
        
        with patch('workflows.ingests.utils.nrcs_utils.nrcs_api_accessor._get_stations') as mock_get:
            mock_get.return_value = [{'dataTimeZone': -8.0}]
            
            # First call: should fetch from API
            result1 = nrcs_utils._convert_publication_time_to_utc(
                '2024-04-01T05:00',
                '09361500:CO:USGS',
            )
            
            # Second call: should use cache
            result2 = nrcs_utils._convert_publication_time_to_utc(
                '2024-04-02T06:00',
                '09361500:CO:USGS',
            )
            
            # Should only call API once (cached)
            assert mock_get.call_count == 1
            
            # April 1, 05:00 PST = April 1, 13:00 UTC
            assert result1 == pd.Timestamp('2024-04-01 13:00:00', tz='UTC')
            # April 2, 06:00 PST = April 2, 14:00 UTC
            assert result2 == pd.Timestamp('2024-04-02 14:00:00', tz='UTC')

    def test_convert_publication_time_fallback_no_timezone(self):
        """Falls back to treating as UTC if timezone unavailable."""
        nrcs_utils._STATION_TIMEZONE_CACHE.clear()
        
        with patch('workflows.ingests.utils.nrcs_utils.nrcs_api_accessor._get_stations') as mock_get:
            mock_get.return_value = []  # No station found
            
            result = nrcs_utils._convert_publication_time_to_utc(
                '2024-04-01T05:00',
                'UNKNOWN:XX:USGS',
            )
            
            # Should treat as UTC (fallback)
            assert result == pd.Timestamp('2024-04-01 05:00:00', tz='UTC')

    def test_convert_publication_time_invalid_date(self):
        """Returns NaT for invalid date strings."""
        result = nrcs_utils._convert_publication_time_to_utc(
            'invalid-date',
            '09361500:CO:USGS',
        )
        
        assert pd.isna(result)

    def test_latest_forecast_revisions_with_timezone(self):
        """_latest_forecast_revisions applies timezone conversion."""
        nrcs_utils._STATION_TIMEZONE_CACHE.clear()
        
        forecast_items = [
            {
                'publicationDate': '2024-04-01T05:00',  # Local time
                'elementCode': 'ROSAACS',
                'forecastPeriod': 'Apr,May,Jun,Jul',
                'issueDate': '2024-04-01T05:15',
                'forecastValues': {'1': 100.0},
                'unitCode': 'AF',
            },
            {
                'publicationDate': '2024-04-02T06:00',  # Later revision
                'elementCode': 'ROSAACS',
                'forecastPeriod': 'Apr,May,Jun,Jul',
                'issueDate': '2024-04-02T06:15',
                'forecastValues': {'1': 110.0},
                'unitCode': 'AF',
            },
        ]
        
        with patch('workflows.ingests.utils.nrcs_utils.nrcs_api_accessor._get_stations') as mock_get:
            mock_get.return_value = [{'dataTimeZone': -7.0}]  # MST
            
            result = nrcs_utils._latest_forecast_revisions(
                forecast_items,
                station_triplet='09361500:CO:USGS',
            )
            
            # Should keep only the latest (April 2 revision)
            assert len(result) == 1
            assert result[0]['publicationDate'] == '2024-04-02T06:00'
            assert result[0]['forecastValues'] == {'1': 110.0}


