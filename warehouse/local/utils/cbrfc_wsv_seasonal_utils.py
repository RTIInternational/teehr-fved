"""CBRFC seasonal water supply variable mapping.

This module provides the variable mapping used in the setup notebook
for CBRFC seasonal water supply forecasts and observations.
"""

CBRFC_SEASONAL_VARIABLE_MAPPING: dict[str, str] = {
    # Forecast variables
    "volume_0407_sum": "Seasonal summed water supply volume (Apr-Jul)",
    # Observed cumsum variables (new naming convention)
    "volume_0407_cumsum": "Cumulative water supply volume (Apr-Jul)",
}

__all__ = ["CBRFC_SEASONAL_VARIABLE_MAPPING"]
