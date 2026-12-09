"""Client accessor and response wrappers for interacting with the NRCS AWDB REST API.

API docs: https://wcc.sc.egov.usda.gov/awdbRestApi/swagger-ui/index.html#/
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any

import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

BASE_URL = "https://wcc.sc.egov.usda.gov/awdbRestApi/services/v1"
DEFAULT_TIMEOUT = 60
# The AWDB API intermittently returns 5xx errors; retry them with backoff.
_RETRY = Retry(
    total=4,
    backoff_factor=2,
    status_forcelist=(500, 502, 503, 504),
    allowed_methods=("GET",),
)


class _DataResponse(list):
    """List of observed data payloads with attached query parameters.

    Subclasses `list` so standard list operations, iteration, indexing,
    and `json.dumps()` continue to work natively.
    """

    def __init__(
        self,
        iterable: Sequence[dict[str, Any]] = (),
        *,
        begin_date: str | None = None,
        end_date: str | None = None,
        duration: str = "DAILY",
        query_params: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(iterable)
        self.begin_date = begin_date
        self.end_date = end_date
        self.duration = duration
        self.query_params = query_params or {}


class _ForecastResponse(list):
    """List of station forecast payloads with attached query metadata.

    Subclasses `list` so standard list operations, iteration, indexing,
    and `json.dumps()` continue to work natively.
    """

    def __init__(
        self,
        iterable: Sequence[dict[str, Any]] = (),
        *,
        begin_publication_date: str | None = None,
        end_publication_date: str | None = None,
        query_params: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(iterable)
        self.begin_publication_date = begin_publication_date
        self.end_publication_date = end_publication_date
        self.query_params = query_params or {}


def _normalize_station_triplet(station_triplet: str) -> str:
    """Normalize station IDs, allowing inputs like 'nrcs-09361500:CO:USGS'."""
    cleaned = station_triplet.strip()
    if cleaned.lower().startswith("nrcs-"):
        cleaned = cleaned[5:]
    return cleaned


def _to_csv(
    value: str | Sequence[str] | None,
    *,
    normalize_station_triplets: bool = False,
) -> str | None:
    if value is None:
        return None
    if isinstance(value, str):
        result = value.strip()
        if normalize_station_triplets and result:
            return _normalize_station_triplet(result)
        return result or None

    items = [str(item).strip() for item in value if str(item).strip()]
    if normalize_station_triplets:
        items = [_normalize_station_triplet(item) for item in items]
    return ",".join(items) if items else None


def _clean_params(params: dict[str, Any]) -> dict[str, Any]:
    return {key: value for key, value in params.items() if value is not None and value != ""}


def _get(endpoint: str, params: dict[str, Any], *, timeout: int = DEFAULT_TIMEOUT) -> Any:
    url = f"{BASE_URL}/{endpoint.lstrip('/')}"
    with requests.Session() as session:
        session.mount("https://", HTTPAdapter(max_retries=_RETRY))
        response = session.get(
            url,
            params=_clean_params(params),
            headers={"accept": "application/json"},
            timeout=timeout,
        )
    response.raise_for_status()
    return response.json()


def _get_data(
    station_triplets: str | Sequence[str],
    elements: str | Sequence[str],
    *,
    duration: str = "DAILY",
    begin_date: str | None = None,
    end_date: str | None = None,
    insert_or_update_begin_date: str | None = None,
    period_ref: str = "END",
    central_tendency_type: str = "NONE",
    return_flags: bool = False,
    return_original_values: bool = False,
    return_suspect_data: bool = False,
    timeout: int = DEFAULT_TIMEOUT,
    **extra_params: Any,
) -> _DataResponse:
    """Get observed data from `/services/v1/data`."""
    params = {
        "stationTriplets": _to_csv(station_triplets, normalize_station_triplets=True),
        "elements": _to_csv(elements),
        "duration": duration,
        "beginDate": begin_date,
        "endDate": end_date,
        "insertOrUpdateBeginDate": insert_or_update_begin_date,
        "periodRef": period_ref,
        "centralTendencyType": central_tendency_type,
        "returnFlags": return_flags,
        "returnOriginalValues": return_original_values,
        "returnSuspectData": return_suspect_data,
    }
    params.update(extra_params)
    raw_response = _get("data", params, timeout=timeout)
    return _DataResponse(
        raw_response or [],
        begin_date=begin_date,
        end_date=end_date,
        duration=duration,
        query_params=_clean_params(params),
    )


def _get_forecasts(
    station_triplets: str | Sequence[str],
    *,
    element_codes: str | Sequence[str] | None = None,
    begin_publication_date: str | None = None,
    end_publication_date: str | None = None,
    exceedence_probabilities: str | Sequence[str | int] | None = None,
    forecast_periods: str | Sequence[str] | None = None,
    timeout: int = DEFAULT_TIMEOUT,
    **extra_params: Any,
) -> _ForecastResponse:
    """Get forecast data for the requested publication-date window."""
    params = {
        "stationTriplets": _to_csv(station_triplets, normalize_station_triplets=True),
        "elementCodes": _to_csv(element_codes),
        "beginPublicationDate": begin_publication_date,
        "endPublicationDate": end_publication_date,
        "exceedenceProbabilities": _to_csv(exceedence_probabilities),
        "forecastPeriods": _to_csv(forecast_periods),
    }
    params.update(extra_params)
    raw_response = _get("forecasts", params, timeout=timeout)

    return _ForecastResponse(
        raw_response or [],
        begin_publication_date=begin_publication_date,
        end_publication_date=end_publication_date,
        query_params=_clean_params(params),
    )


__all__: list[str] = []
