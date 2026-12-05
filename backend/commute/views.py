"""HTTP views for MetroSetu API endpoints."""

import json
from django.http import JsonResponse
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_GET, require_POST

from .assistant import resolve_assistant_doubt, resolve_places
from .data_loader import load_transit_data
from .recommender import build_recommendation


@require_GET
def stations_view(request):
    """GET /api/stations: return stations and their destinations from transit.json."""
    data = load_transit_data()
    stations = [
        {
            "id": st.get("id"),
            "name": st.get("name"),
            "platforms": st.get("platforms", []),
            "exits": st.get("exits", []),
            "destinations": st.get("destinations", []),
            "transport": st.get("transport", []),
            "crowd": st.get("crowd", {}),
            "disruptions": st.get("disruptions", {}),
        }
        for st in data.get("stations", [])
    ]
    return JsonResponse(
        {
            "line": data.get("line"),
            "data_note": data.get("data_note"),
            "time_bands": data.get("time_bands", []),
            "stations": stations,
        },
        json_dumps_params={"ensure_ascii": False},
    )


def _parse_json_body(request):
    try:
        payload = json.loads(request.body.decode("utf-8") or "{}")
    except (UnicodeDecodeError, json.JSONDecodeError):
        return None, JsonResponse({"error": "Invalid JSON body."}, status=400)
    if not isinstance(payload, dict):
        return None, JsonResponse({"error": "Request body must be a JSON object."}, status=400)
    return payload, None


@csrf_exempt
@require_POST
def recommend_view(request):
    """POST /api/recommend: recommend platform, exit, transport options, and buffer."""
    payload, err_resp = _parse_json_body(request)
    if err_resp is not None:
        return err_resp

    data = load_transit_data()
    try:
        result = build_recommendation(data, payload)
    except LookupError as exc:
        return JsonResponse({"error": str(exc)}, status=404)
    except ValueError as exc:
        return JsonResponse({"error": str(exc)}, status=400)

    return JsonResponse(result, json_dumps_params={"ensure_ascii": False})


@csrf_exempt
@require_POST
def resolve_place_view(request):
    """POST /api/resolve-place: identify nearby/keyword places for OpenStreetMap selection."""
    payload, err_resp = _parse_json_body(request)
    if err_resp is not None:
        return err_resp

    data = load_transit_data()
    try:
        result = resolve_places(data, payload)
    except LookupError as exc:
        return JsonResponse({"error": str(exc)}, status=404)
    except ValueError as exc:
        return JsonResponse({"error": str(exc)}, status=400)

    return JsonResponse(result, json_dumps_params={"ensure_ascii": False})


@csrf_exempt
@require_POST
def assistant_view(request):
    """POST /api/assistant: resolve commuter doubts in EN/HI/MR with Gemini + Python fallback."""
    payload, err_resp = _parse_json_body(request)
    if err_resp is not None:
        return err_resp

    data = load_transit_data()
    try:
        result = resolve_assistant_doubt(data, payload)
    except ValueError as exc:
        return JsonResponse({"error": str(exc)}, status=400)

    return JsonResponse(result, json_dumps_params={"ensure_ascii": False})
