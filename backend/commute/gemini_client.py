"""Gemini (google-genai SDK) integration with forced JSON extraction and 5s timeout fallback."""

from concurrent.futures import ThreadPoolExecutor, TimeoutError as FuturesTimeoutError
import json
import os
import threading
from typing import Any

from django.conf import settings
from google import genai
from google.genai import types
from pydantic import BaseModel, Field

GEMINI_TIMEOUT_SEC = 5.0

_EXECUTOR = ThreadPoolExecutor(max_workers=4)
_CLIENT_LOCK = threading.Lock()
_CLIENT_CACHE: dict[str, genai.Client] = {}


class PreferencesSchema(BaseModel):
    direction: str | None = Field(
        default=None,
        description="Metro line direction/towards destination if mentioned (e.g. PCMC or Swargate), else null.",
    )
    preferred_mode: str | None = Field(
        default=None,
        description="Preferred last-mile transport mode if mentioned (auto_rickshaw, feeder_bus, walk), else null.",
    )
    lift_needed: bool = Field(
        default=False,
        description="True if the commuter mentions needing a lift, elevator, or wheelchair/step-free access.",
    )


class QueryExtractionSchema(BaseModel):
    station: str | None = Field(
        default=None,
        description="Exact station name from the provided valid stations list, or null if not mentioned.",
    )
    destination: str | None = Field(
        default=None,
        description="Exact destination name from the provided valid destinations list, or null if none matches.",
    )
    preferences: PreferencesSchema = Field(default_factory=PreferencesSchema)


class PlaceSuggestionItem(BaseModel):
    label: str = Field(description="Short display name of the place.")
    osm_query: str = Field(description="Search query to locate this place on OpenStreetMap.")
    matched_station: str | None = Field(
        default=None,
        description="Nearest or matching station name from valid stations list, or null.",
    )
    matched_destination: str | None = Field(
        default=None,
        description="Exact destination name from valid destinations list if applicable, or null.",
    )
    reason: str = Field(description="Brief 4-8 word reason why this matches the user query.")


class PlaceResolutionSchema(BaseModel):
    suggestions: list[PlaceSuggestionItem] = Field(default_factory=list)


def _get_api_key_and_model() -> tuple[str, str]:
    api_key = (
        os.environ.get("GEMINI_API_KEY", "").strip()
        or getattr(settings, "GEMINI_API_KEY", "").strip()
    )
    model = (
        os.environ.get("GEMINI_MODEL", "").strip()
        or getattr(settings, "GEMINI_MODEL", "gemini-3.5-flash-lite").strip()
        or "gemini-3.5-flash-lite"
    )
    return api_key, model


def _build_client(api_key: str) -> genai.Client:
    with _CLIENT_LOCK:
        client = _CLIENT_CACHE.get(api_key)
        if client is None:
            client = genai.Client(
                api_key=api_key,
                http_options=types.HttpOptions(
                    retry_options=types.HttpRetryOptions(attempts=1),
                ),
            )
            _CLIENT_CACHE[api_key] = client
        return client


def _run_with_timeout(fn, timeout_sec: float = GEMINI_TIMEOUT_SEC):
    future = _EXECUTOR.submit(fn)
    return future.result(timeout=timeout_sec)


def _match_exact_ci(value: str | None, valid_items: list[str]) -> str | None:
    if not value:
        return None
    norm = value.strip().lower()
    for item in valid_items:
        if item.strip().lower() == norm:
            return item
    return None


def extract_query_intent(
    query: str,
    stations: list[dict[str, Any]],
    language: str,
    selected_station: dict[str, Any] | None = None,
) -> dict[str, Any] | None:
    """Use Gemini forced JSON output to extract {station, destination, preferences} from query."""
    api_key, model = _get_api_key_and_model()
    if not api_key or not query.strip():
        return None

    valid_stations = [s["name"] for s in stations if s.get("name")]
    valid_destinations: list[str] = []
    catalog_lines: list[str] = []

    scope_stations = [selected_station] if selected_station is not None else stations
    for st in scope_stations:
        st_name = st.get("name", "")
        platforms = ", ".join(p.get("towards", "") for p in st.get("platforms", []) if p.get("towards"))
        dest_entries = []
        for d in st.get("destinations", []):
            d_name = d.get("name", "")
            if d_name and d_name not in valid_destinations:
                valid_destinations.append(d_name)
            aliases = ", ".join(d.get("aliases", []))
            dest_entries.append(f"{d_name} (aliases: {aliases})")
        catalog_lines.append(
            f"- Station: {st_name} | Directions: [{platforms}] | Destinations: {'; '.join(dest_entries)}"
        )

    prompt = (
        "Extract transit intent from the user query (which may be in English, Hindi, or Marathi).\n"
        f"Language hint: {language}\n"
        f"Valid station names (choose ONLY from this list or null): {json.dumps(valid_stations, ensure_ascii=False)}\n"
        f"Valid destination names (choose ONLY from this list or null): {json.dumps(valid_destinations, ensure_ascii=False)}\n"
        "Transit catalog:\n"
        + "\n".join(catalog_lines)
        + f"\n\nUser query: {query}\n"
        "Return strict JSON matching the schema. station and destination MUST be exact strings from the valid lists or null."
    )

    def _call():
        client = _build_client(api_key)
        response = client.models.generate_content(
            model=model,
            contents=prompt,
            config=types.GenerateContentConfig(
                response_mime_type="application/json",
                response_schema=QueryExtractionSchema,
                temperature=0.0,
            ),
        )
        raw_text = (response.text or "").strip()
        if not raw_text:
            raise ValueError("Empty Gemini JSON response")
        parsed = json.loads(raw_text)
        extracted_station = _match_exact_ci(parsed.get("station"), valid_stations)
        extracted_dest = _match_exact_ci(parsed.get("destination"), valid_destinations)
        prefs = parsed.get("preferences") or {}
        if not isinstance(prefs, dict):
            prefs = {}
        return {
            "station": extracted_station,
            "destination": extracted_dest,
            "preferences": {
                "direction": prefs.get("direction"),
                "preferred_mode": prefs.get("preferred_mode"),
                "lift_needed": bool(prefs.get("lift_needed", False)),
            },
        }

    try:
        return _run_with_timeout(_call, GEMINI_TIMEOUT_SEC)
    except (FuturesTimeoutError, Exception):
        return None


def generate_friendly_explanation(facts: dict[str, Any], language: str) -> str | None:
    """Ask Gemini for a 2-3 sentence friendly explanation in language using ONLY computed facts."""
    api_key, model = _get_api_key_and_model()
    if not api_key:
        return None

    lang_names = {
        "en": "English",
        "hi": "Hindi (Devanagari script)",
        "mr": "Marathi (Devanagari script)",
    }
    target_lang = lang_names.get(language, "English")

    prompt = (
        f"Write a warm, concise 2-3 sentence commute explanation in {target_lang}.\n"
        "Rules:\n"
        "- Use ONLY the facts in the JSON below. Never invent any station, exit, time, cost, mode, or crowd level.\n"
        "- Mention the platform (and towards direction), recommended exit, top last-mile option (with cost and time), "
        "crowd level, and total transfer buffer minutes.\n"
        "- If alternate is non-null, briefly include the disruption and alternate route.\n"
        "- Output plain text only (no markdown bullets or headings).\n\n"
        f"Computed facts JSON:\n{json.dumps(facts, ensure_ascii=False)}"
    )

    def _call():
        client = _build_client(api_key)
        response = client.models.generate_content(
            model=model,
            contents=prompt,
            config=types.GenerateContentConfig(
                temperature=0.3,
                max_output_tokens=240,
            ),
        )
        text = (response.text or "").strip()
        return text or None

    try:
        return _run_with_timeout(_call, GEMINI_TIMEOUT_SEC)
    except (FuturesTimeoutError, Exception):
        return None


def resolve_place_suggestions(
    query: str,
    stations: list[dict[str, Any]],
    language: str,
    selected_station: dict[str, Any] | None = None,
) -> list[dict[str, Any]] | None:
    """Use Gemini forced JSON output to identify nearby/keyword places for OpenStreetMap selection."""
    api_key, model = _get_api_key_and_model()
    if not api_key or not query.strip():
        return None

    valid_stations = [s["name"] for s in stations if s.get("name")]
    valid_destinations: list[str] = []
    catalog_lines: list[str] = []

    scope = [selected_station] if selected_station is not None else stations
    for st in scope:
        st_name = st.get("name", "")
        dest_entries = []
        for d in st.get("destinations", []):
            d_name = d.get("name", "")
            if d_name and d_name not in valid_destinations:
                valid_destinations.append(d_name)
            aliases = ", ".join(d.get("aliases", []))
            dest_entries.append(f"{d_name} (exit {d.get('best_exit')}, aliases: {aliases})")
        catalog_lines.append(f"- Station: {st_name} | Destinations: {'; '.join(dest_entries)}")

    prompt = (
        "The user typed a keyword, landmark, or nearby location description in English, Hindi, or Marathi.\n"
        f"Language: {language}\n"
        f"Valid stations: {json.dumps(valid_stations, ensure_ascii=False)}\n"
        f"Valid catalog destinations: {json.dumps(valid_destinations, ensure_ascii=False)}\n"
        "Catalog:\n"
        + "\n".join(catalog_lines)
        + f"\n\nUser input: {query}\n"
        "Return 1 to 3 relevant place suggestions in JSON. If the user mentions a place near/around a known area "
        "(e.g. 'near COEP', 'hospital ke paas', 'JM Road', 'Shaniwar Wada'), provide a clean 'label', an accurate "
        "'osm_query' (including city/area context so OpenStreetMap finds it cleanly), and set matched_station / "
        "matched_destination ONLY from the valid lists (or null if it is a separate nearby place)."
    )

    def _call():
        client = _build_client(api_key)
        response = client.models.generate_content(
            model=model,
            contents=prompt,
            config=types.GenerateContentConfig(
                response_mime_type="application/json",
                response_schema=PlaceResolutionSchema,
                temperature=0.1,
            ),
        )
        raw_text = (response.text or "").strip()
        if not raw_text:
            raise ValueError("Empty place resolution JSON")
        parsed = json.loads(raw_text)
        items = parsed.get("suggestions") or []
        cleaned = []
        for item in items[:4]:
            if not isinstance(item, dict) or not item.get("label"):
                continue
            cleaned.append(
                {
                    "label": str(item["label"]).strip(),
                    "osm_query": str(item.get("osm_query") or item["label"]).strip(),
                    "matched_station": _match_exact_ci(item.get("matched_station"), valid_stations),
                    "matched_destination": _match_exact_ci(
                        item.get("matched_destination"), valid_destinations
                    ),
                    "reason": str(item.get("reason") or "").strip(),
                }
            )
        return cleaned

    try:
        return _run_with_timeout(_call, GEMINI_TIMEOUT_SEC)
    except (FuturesTimeoutError, Exception):
        return None


def answer_commute_doubt(
    message: str,
    transit_data: dict[str, Any],
    context: dict[str, Any],
    language: str,
    history: list[dict[str, str]] | None = None,
) -> str | None:
    """Answer any commuter question/doubt grounded strictly in transit.json + computed context."""
    api_key, model = _get_api_key_and_model()
    if not api_key or not message.strip():
        return None

    lang_names = {
        "en": "English",
        "hi": "Hindi (Devanagari script)",
        "mr": "Marathi (Devanagari script)",
    }
    target_lang = lang_names.get(language, "English")

    recent_history = (history or [])[-4:]
    prompt = (
        f"You are MetroSetu Voice Commute Assistant. Reply in {target_lang} in 2-4 clear, friendly, spoken-ready sentences.\n"
        "Rules:\n"
        "- Answer the user's specific doubt (lifts, exits, crowd, platforms, transport fares/wait times, disruptions, or directions) "
        "using ONLY the transit data and active context JSON below.\n"
        "- Never invent stations, exits, prices, or times not present in the JSON.\n"
        "- If something isn't in the dataset, say so politely and tell them what information is available.\n"
        "- Output plain conversational text (no markdown bullets or asterisks so text-to-speech reads cleanly).\n\n"
        f"Active commuter context:\n{json.dumps(context, ensure_ascii=False)}\n\n"
        f"Transit dataset:\n{json.dumps(transit_data, ensure_ascii=False)}\n\n"
        f"Recent conversation:\n{json.dumps(recent_history, ensure_ascii=False)}\n\n"
        f"User question: {message}"
    )

    def _call():
        client = _build_client(api_key)
        response = client.models.generate_content(
            model=model,
            contents=prompt,
            config=types.GenerateContentConfig(
                temperature=0.3,
                max_output_tokens=280,
            ),
        )
        text = (response.text or "").strip()
        return text or None

    try:
        return _run_with_timeout(_call, GEMINI_TIMEOUT_SEC)
    except (FuturesTimeoutError, Exception):
        return None
