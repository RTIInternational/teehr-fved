"""CBRFC seasonal water supply variable mapping.

This module provides the variable mapping used in the setup notebook
for CBRFC seasonal water supply forecasts and observations.
"""

CBRFC_SEASONAL_VARIABLE_MAPPING: dict[str, str] = {
    # Forecast variables
    "volume_0407_sum": "Seasonal summed water supply volume (Apr-Jul)",
    "volume_0106_sum": "Seasonal summed water supply volume (Jan-Jun)",
    "volume_0105_sum": "Seasonal summed water supply volume (Jan-May)",
    # Observed cumsum variables (new naming convention)
    "volume_0407_cumsum": "Seasonal summed water supply volume (Apr-Jul) (cumsum)",
    "volume_0106_cumsum": "Seasonal summed water supply volume (Jan-Jun) (cumsum)",
    "volume_0105_cumsum": "Seasonal summed water supply volume (Jan-May) (cumsum)",
}

__all__ = ["CBRFC_SEASONAL_VARIABLE_MAPPING"]
