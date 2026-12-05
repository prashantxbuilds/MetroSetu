"""Plain-Python + Gemini place resolution and voice doubt-resolution helpers."""

from typing import Any

from .gemini_client import answer_commute_doubt, resolve_place_suggestions
from .recommender import (
    CROWD_DELAY_MIN,
    _find_station,
    _normalize,
    _score_term_match,
    _tokenize,
    build_recommendation,
)


def resolve_places(data: dict[str, Any], payload: dict[str, Any]) -> dict[str, Any]:
    """Resolve keyword or nearby-location queries into selectable OpenStreetMap place suggestions."""
    stations = data.get("stations", [])
    query = (payload.get("query") or "").strip()
    if not query:
        raise ValueError("Query must not be empty.")

    lang = (payload.get("language") or "en").lower()
    if lang not in ("en", "hi", "mr"):
        lang = "en"

    station_ref = payload.get("destination_station") or payload.get("station")
    station_obj = _find_station(stations, station_ref)
    if station_ref and station_obj is None:
        raise LookupError(f"Unknown station: {station_ref}")

    # 1. Keyword + alias scoring over transit.json
    query_norm = _normalize(query)
    query_tokens = _tokenize(query_norm)
    keyword_matches: list[tuple[float, dict[str, Any]]] = []
    scope = [station_obj] if station_obj is not None else stations

    for st in scope:
        for dest in st.get("destinations", []):
            terms = [dest.get("name", ""), *dest.get("aliases", [])]
            best_score = 0.0
            for term in terms:
                score, _ = _score_term_match(query_norm, query_tokens, term)
                if score > best_score:
                    best_score = score
            if best_score > 0:
                keyword_matches.append(
                    (
                        best_score,
                        {
                            "label": dest["name"],
                            "osm_query": f"{dest['name']} {st['name']}",
                            "matched_station": st["name"],
                            "matched_station_id": st["id"],
                            "matched_destination": dest["name"],
                            "reason": f"Matched near {st['name']} (Exit {dest.get('best_exit')})",
                        },
                    )
                )

    keyword_matches.sort(key=lambda item: -item[0])

    # 2. Gemini AI nearby/intent place suggestions
    ai_suggestions = resolve_place_suggestions(query, stations, lang, selected_station=station_obj)
    source = "gemini" if ai_suggestions is not None else "fallback"

    merged: list[dict[str, Any]] = []
    seen_labels: set[str] = set()

    if ai_suggestions:
        for item in ai_suggestions:
            key = item["label"].lower()
            if key in seen_labels:
                continue
            seen_labels.add(key)
            st_obj = _find_station(stations, item.get("matched_station")) or station_obj
            merged.append(
                {
                    "label": item["label"],
                    "osm_query": item["osm_query"],
                    "matched_station": st_obj["name"] if st_obj else None,
                    "matched_station_id": st_obj["id"] if st_obj else None,
                    "matched_destination": item.get("matched_destination"),
                    "reason": item.get("reason") or "AI nearby location match",
                }
            )

    for _, item in keyword_matches[:3]:
        key = item["label"].lower()
        if key in seen_labels:
            continue
        seen_labels.add(key)
        merged.append(item)

    # Always provide a direct OpenStreetMap search suggestion for custom nearby places
    if not merged:
        area_hint = f"{query} {station_obj['name']}" if station_obj else query
        merged.append(
            {
                "label": query,
                "osm_query": area_hint,
                "matched_station": station_obj["name"] if station_obj else None,
                "matched_station_id": station_obj["id"] if station_obj else None,
                "matched_destination": None,
                "reason": "Search directly on OpenStreetMap",
            }
        )

    return {
        "suggestions": merged[:4],
        "source": source,
    }


def _fallback_doubt_answer(
    message: str,
    data: dict[str, Any],
    station_obj: dict[str, Any] | None,
    time_band: str,
    lang: str,
    route_result: dict[str, Any] | None,
) -> str:
    msg = _normalize(message)
    stations = data.get("stations", [])
    target_station = station_obj or (stations[0] if stations else None)

    if route_result is not None:
        return route_result["explanation"]

    if target_station is None:
        return "No transit station data is currently loaded."

    st_name = target_station.get("name", "")

    # 1. Lift / accessibility questions
    if any(k in msg for k in ("lift", "elevator", "wheelchair", "stairs", "लिफ्ट", "सीढ़ी", "लिफ्ट")):
        lift_exits = [e["name"] for e in target_station.get("exits", []) if e.get("has_lift")]
        if lang == "hi":
            if lift_exits:
                return f"{st_name} स्टेशन पर {', '.join(lift_exits)} पर लिफ्ट उपलब्ध है।"
            return f"{st_name} स्टेशन के किसी भी एग्जिट पर लिफ्ट उपलब्ध नहीं है।"
        if lang == "mr":
            if lift_exits:
                return f"{st_name} स्थानकावर {', '.join(lift_exits)} येथे लिफ्ट उपलब्ध आहे."
            return f"{st_name} स्थानकावरील कोणत्याही एक्झिटवर लिफ्ट उपलब्ध नाही."
        if lift_exits:
            return f"At {st_name}, lift access is available at {', '.join(lift_exits)}."
        return f"None of the exits at {st_name} currently have lift access."

    # 2. Crowd questions
    if any(k in msg for k in ("crowd", "busy", "rush", "भीड़", "गर्दी")):
        crowd_map = target_station.get("crowd", {})
        parts = []
        for ex in target_station.get("exits", []):
            lvl = crowd_map.get(ex["id"], {}).get(time_band, "low")
            delay = CROWD_DELAY_MIN.get(lvl, 0)
            parts.append(f"{ex['name']}: {lvl} (+{delay} min)")
        if lang == "hi":
            return f"{st_name} ({time_band}) पर भीड़ की स्थिति: {'; '.join(parts)}।"
        if lang == "mr":
            return f"{st_name} ({time_band}) येथे गर्दीची स्थिती: {'; '.join(parts)}."
        return f"Crowd levels at {st_name} during {time_band.replace('_', ' ')}: {'; '.join(parts)}."

    # 3. Platform / direction questions
    if any(k in msg for k in ("platform", "towards", "direction", "प्लेटफॉर्म", "प्लॅटफॉर्म", "दिशा")):
        plats = ", ".join(
            f"{p['id'].upper()} (towards {p['towards']})" for p in target_station.get("platforms", [])
        )
        if lang == "hi":
            return f"{st_name} स्टेशन के प्लेटफॉर्म: {plats}।"
        if lang == "mr":
            return f"{st_name} स्थानकावरील प्लॅटफॉर्म: {plats}."
        return f"Platforms at {st_name}: {plats}."

    # 4. Exit / transport / fare questions
    if any(k in msg for k in ("exit", "gate", "auto", "bus", "fare", "cost", "किराया", "भाडे", "एग्जिट", "एक्झिट")):
        exits_summary = ", ".join(e["name"] for e in target_station.get("exits", []))
        dests_summary = ", ".join(d["name"] for d in target_station.get("destinations", []))
        if lang == "hi":
            return f"{st_name} पर एग्जिट हैं: {exits_summary}। प्रमुख गंतव्य: {dests_summary}।"
        if lang == "mr":
            return f"{st_name} वर एक्झिट आहेत: {exits_summary}. प्रमुख ठिकाणे: {dests_summary}."
        return f"Exits at {st_name}: {exits_summary}. Listed destinations include: {dests_summary}."

    # Default helpful summary of available stations & destinations
    station_names = ", ".join(s["name"] for s in stations)
    dests = ", ".join(d["name"] for d in target_station.get("destinations", []))
    if lang == "hi":
        return f"उपलब्ध स्टेशन: {station_names}। {st_name} के पास प्रमुख स्थान: {dests}। आप किसी भी स्थान, एग्जिट, लिफ्ट या भीड़ के बारे में पूछ सकते हैं।"
    if lang == "mr":
        return f"उपलब्ध स्थानके: {station_names}. {st_name} जवळील ठिकाणे: {dests}. तुम्ही ठिकाण, एक्झिट, लिफ्ट किंवा गर्दीबद्दल विचारू शकता."
    return (
        f"Available stations: {station_names}. Destinations near {st_name}: {dests}. "
        "Ask me about any destination route, exit lifts, crowd levels, or last-mile fares."
    )


def resolve_assistant_doubt(data: dict[str, Any], payload: dict[str, Any]) -> dict[str, Any]:
    """Resolve any user commute doubt (and attach route recommendation if applicable)."""
    stations = data.get("stations", [])
    time_bands = data.get("time_bands", [])
    message = (payload.get("message") or payload.get("query") or "").strip()
    if not message:
        raise ValueError("Message must not be empty.")

    lang = (payload.get("language") or "en").lower()
    if lang not in ("en", "hi", "mr"):
        lang = "en"

    time_band = payload.get("time_band")
    if not time_band or (time_bands and time_band not in time_bands):
        time_band = time_bands[0] if time_bands else "midday"

    dest_station_ref = payload.get("destination_station") or payload.get("station")
    source_station_ref = payload.get("source_station")
    station_obj = _find_station(stations, dest_station_ref)

    # Check if message mentions a station explicitly (overrides context station for Q&A)
    msg_norm = _normalize(message)
    for st in stations:
        if _normalize(st.get("name", "")) in msg_norm:
            station_obj = st
            break

    # Try computing a route recommendation if the message maps to a destination
    route_result = None
    try:
        route_payload = {
            "query": message,
            "language": lang,
            "source_station": source_station_ref,
            "destination_station": station_obj["id"] if station_obj else dest_station_ref,
            "time_band": time_band,
            "disruptions": payload.get("disruptions") or {},
        }
        route_result = build_recommendation(data, route_payload)
    except (LookupError, ValueError):
        route_result = None

    context = {
        "source_station": source_station_ref,
        "destination_station": station_obj["name"] if station_obj else dest_station_ref,
        "time_band": time_band,
        "disruptions": payload.get("disruptions") or {},
        "computed_route": route_result,
    }
    history = payload.get("history") if isinstance(payload.get("history"), list) else []

    gemini_reply = answer_commute_doubt(message, data, context, lang, history=history)
    if gemini_reply:
        return {
            "reply": gemini_reply,
            "language": lang,
            "source": "gemini",
            "route": route_result,
        }

    fallback_reply = _fallback_doubt_answer(
        message=message,
        data=data,
        station_obj=station_obj,
        time_band=time_band,
        lang=lang,
        route_result=route_result,
    )
    return {
        "reply": fallback_reply,
        "language": lang,
        "source": "fallback",
        "route": route_result,
    }
