"""Plain-Python last-mile recommendation engine driven solely by transit.json."""

from difflib import SequenceMatcher
import re
from typing import Any

from .gemini_client import extract_query_intent, generate_friendly_explanation

CROWD_DELAY_MIN = {
    "low": 0,
    "medium": 2,
    "high": 4,
}

AVAILABILITY_SCORE = {
    "high": 1.0,
    "medium": 0.6,
    "low": 0.25,
}

CROWD_SCORE = {
    "low": 1.0,
    "medium": 0.6,
    "high": 0.3,
}

MODE_LABELS = {
    "en": {
        "auto_rickshaw": "Auto Rickshaw",
        "feeder_bus": "Feeder Bus",
        "walk": "Walk",
    },
    "hi": {
        "auto_rickshaw": "ऑटो रिक्शा",
        "feeder_bus": "फीडर बस",
        "walk": "पैदल",
    },
    "mr": {
        "auto_rickshaw": "ऑटो रिक्षा",
        "feeder_bus": "फीडर बस",
        "walk": "चालत",
    },
}

CROWD_LABELS = {
    "en": {"low": "low", "medium": "medium", "high": "high"},
    "hi": {"low": "कम", "medium": "मध्यम", "high": "ज्यादा"},
    "mr": {"low": "कमी", "medium": "मध्यम", "high": "जास्त"},
}


def _normalize(text: str) -> str:
    return re.sub(r"\s+", " ", (text or "").strip().lower())


def _tokenize(text: str) -> set[str]:
    return {tok for tok in re.findall(r"\w+", text.lower()) if len(tok) >= 2}


def _mode_label(mode: str, lang: str) -> str:
    labels = MODE_LABELS.get(lang, MODE_LABELS["en"])
    return labels.get(mode, mode.replace("_", " ").title())


def _is_auto_mode(mode: str) -> bool:
    return mode == "auto_rickshaw" or "auto" in mode.lower()


def _find_station(stations: list[dict], station_ref: str | None) -> dict | None:
    if not station_ref:
        return None
    ref_norm = _normalize(station_ref)
    for st in stations:
        if _normalize(st.get("id", "")) == ref_norm or _normalize(st.get("name", "")) == ref_norm:
            return st
    return None


def _score_term_match(query_norm: str, query_tokens: set[str], term: str) -> tuple[float, str]:
    term_norm = _normalize(term)
    if not term_norm:
        return 0.0, ""
    if query_norm == term_norm:
        return 1000.0 + len(term_norm), term_norm
    if re.search(rf"(?<!\w){re.escape(term_norm)}(?!\w)", query_norm):
        return 500.0 + len(term_norm), term_norm
    if term_norm in query_norm:
        return 300.0 + len(term_norm), term_norm
    if len(query_norm) >= 2 and query_norm in term_norm:
        return 200.0 + len(query_norm), term_norm

    term_tokens = _tokenize(term_norm)
    if query_tokens and term_tokens:
        overlap = len(query_tokens & term_tokens)
        if overlap > 0:
            ratio = overlap / len(term_tokens)
            return 100.0 * ratio + overlap, term_norm

    seq_ratio = SequenceMatcher(None, query_norm, term_norm).ratio()
    if seq_ratio >= 0.65:
        return 80.0 * seq_ratio, term_norm
    return 0.0, ""


def _match_destination(
    stations: list[dict],
    query: str,
    station_obj: dict | None,
) -> tuple[dict, dict, str]:
    query_norm = _normalize(query)
    if not query_norm:
        raise ValueError("Query must not be empty.")
    query_tokens = _tokenize(query_norm)

    candidates = [station_obj] if station_obj is not None else stations
    best: tuple[float, dict, dict, str] | None = None

    for st in candidates:
        st_bonus = 20.0 if _normalize(st.get("name", "")) in query_norm else 0.0
        for dest in st.get("destinations", []):
            terms = [dest.get("name", ""), *dest.get("aliases", [])]
            for term in terms:
                score, matched_term = _score_term_match(query_norm, query_tokens, term)
                if score > 0:
                    total = score + st_bonus
                    if best is None or total > best[0]:
                        best = (total, st, dest, matched_term)

    if best is None:
        raise LookupError("No matching destination found for the given query.")
    return best[1], best[2], best[3]


def _pick_platform(
    station: dict,
    query: str,
    matched_term: str,
    direction_hint: str | None = None,
) -> dict:
    platforms = station.get("platforms", [])
    if not platforms:
        return {"id": "", "towards": ""}

    # 1. Explicit direction/towards/platform hint in request body
    if direction_hint:
        hint_norm = _normalize(direction_hint)
        for p in platforms:
            pid = _normalize(p.get("id", ""))
            towards = _normalize(p.get("towards", ""))
            if hint_norm == pid or hint_norm in towards or towards in hint_norm:
                return p
            for tok in _tokenize(towards):
                if len(tok) >= 3 and tok in hint_norm:
                    return p

    # 2. Infer direction from query text excluding the matched destination term
    query_norm = _normalize(query)
    residual = re.sub(re.escape(matched_term), " ", query_norm) if matched_term else query_norm
    residual = _normalize(residual)

    if residual:
        for p in platforms:
            pid = _normalize(p.get("id", ""))
            towards = _normalize(p.get("towards", ""))
            if pid and re.search(rf"(?<!\w){re.escape(pid)}(?!\w)", residual):
                return p
            if towards and towards in residual:
                return p
            for tok in _tokenize(towards):
                if len(tok) >= 3 and re.search(rf"(?<!\w){re.escape(tok)}(?!\w)", residual):
                    return p

    return platforms[0]


def _score_option(opt: dict, crowd_level: str) -> dict:
    total_time = opt.get("time_min", 0) + opt.get("wait_min", 0)
    time_score = max(0.0, 1.0 - total_time / 40.0)
    cost_score = max(0.0, 1.0 - opt.get("cost_inr", 0) / 80.0)
    avail = opt.get("availability", "medium")
    avail_score = AVAILABILITY_SCORE.get(avail, 0.5)
    crowd_score = CROWD_SCORE.get(crowd_level, 0.5)

    composite = (
        0.45 * time_score
        + 0.25 * cost_score
        + 0.20 * avail_score
        + 0.10 * crowd_score
    ) * 100.0

    return {
        "mode": opt["mode"],
        "cost_inr": opt["cost_inr"],
        "time_min": opt["time_min"],
        "wait_min": opt["wait_min"],
        "availability": avail,
        "score": round(composite, 1),
        "score_breakdown": {
            "time": round(time_score * 100, 1),
            "cost": round(cost_score * 100, 1),
            "availability": round(avail_score * 100, 1),
            "crowd": round(crowd_score * 100, 1),
        },
    }


def _ranked_options_for_exit(
    station: dict,
    exit_id: str,
    time_band: str,
    auto_unavailable: bool,
) -> list[dict]:
    crowd_level = station.get("crowd", {}).get(exit_id, {}).get(time_band, "low")
    options = []
    for opt in station.get("transport", []):
        if opt.get("exit") != exit_id:
            continue
        if auto_unavailable and _is_auto_mode(opt.get("mode", "")):
            continue
        options.append(_score_option(opt, crowd_level))

    options.sort(
        key=lambda o: (
            -o["score"],
            o["time_min"] + o["wait_min"],
            o["cost_inr"],
        )
    )
    return options


def _select_best_open_exit(
    station: dict,
    open_exits: list[dict],
    platform_id: str,
    time_band: str,
    auto_unavailable: bool,
    prefer_motorized: bool = False,
) -> tuple[dict, list[dict]]:
    best_choice: tuple[tuple, dict, list[dict]] | None = None
    for ex in open_exits:
        opts = _ranked_options_for_exit(station, ex["id"], time_band, auto_unavailable)
        walk_from_platform = ex.get("walk_min", {}).get(platform_id, 999)
        top_score = opts[0]["score"] if opts else -1.0
        has_motorized = any(o["mode"] != "walk" for o in opts)
        rank_key = (
            1 if opts else 0,
            1 if (prefer_motorized and has_motorized) else 0,
            top_score,
            -walk_from_platform,
        )
        if best_choice is None or rank_key > best_choice[0]:
            best_choice = (rank_key, ex, opts)

    assert best_choice is not None
    return best_choice[1], best_choice[2]


def _format_crowd_message(exit_name: str, crowd_level: str, delay_min: int, lang: str) -> str:
    level_label = CROWD_LABELS.get(lang, CROWD_LABELS["en"]).get(crowd_level, crowd_level)
    if lang == "hi":
        return f"{exit_name} पर भीड़ {level_label} है (अतिरिक्त देरी: {delay_min} मिनट)।"
    if lang == "mr":
        return f"{exit_name} येथे गर्दी {level_label} आहे (अतिरिक्त विलंब: {delay_min} मिनिटे)."
    return f"Crowd at {exit_name} is {level_label} (estimated delay: {delay_min} min)."


def _format_alternate_reason(
    best_exit_id: str,
    best_exit_closed: bool,
    auto_unavailable: bool,
    alt_exit_name: str,
    alt_mode: str,
    lang: str,
) -> str:
    mode_name = _mode_label(alt_mode, lang)
    is_walk = alt_mode == "walk"
    if best_exit_closed and auto_unavailable:
        if lang == "hi":
            action = f"{alt_exit_name} से पैदल जाएं।" if is_walk else f"{alt_exit_name} से {mode_name} लें।"
            return f"एग्जिट {best_exit_id} बंद है और ऑटो उपलब्ध नहीं हैं; {action}"
        if lang == "mr":
            action = f"{alt_exit_name} मधून चालत जा." if is_walk else f"{alt_exit_name} वरून {mode_name} घ्या."
            return f"एक्झिट {best_exit_id} बंद आहे आणि ऑटो उपलब्ध नाहीत; {action}"
        action = f"walk from {alt_exit_name}." if is_walk else f"use {alt_exit_name} with {mode_name}."
        return f"Exit {best_exit_id} is closed and autos are unavailable; {action}"
    if best_exit_closed:
        if lang == "hi":
            action = f"{alt_exit_name} से पैदल जाएं।" if is_walk else f"{alt_exit_name} से {mode_name} लें।"
            return f"एग्जिट {best_exit_id} बंद है; इसके बजाय {action}"
        if lang == "mr":
            action = f"{alt_exit_name} मधून चालत जा." if is_walk else f"{alt_exit_name} वरून {mode_name} घ्या."
            return f"एक्झिट {best_exit_id} बंद आहे; त्याऐवजी {action}"
        action = f"walk from {alt_exit_name} instead." if is_walk else f"use {alt_exit_name} with {mode_name} instead."
        return f"Exit {best_exit_id} is closed; {action}"
    if lang == "hi":
        return (
            f"ऑटो रिक्शा उपलब्ध नहीं हैं; वैकल्पिक रूप से {alt_exit_name} से पैदल जा सकते हैं।"
            if is_walk
            else f"ऑटो रिक्शा उपलब्ध नहीं हैं; वैकल्पिक रूप से {alt_exit_name} से {mode_name} उपलब्ध है।"
        )
    if lang == "mr":
        return (
            f"ऑटो रिक्षा उपलब्ध नाहीत; पर्यायी म्हणून {alt_exit_name} मधून चालत जाता येते."
            if is_walk
            else f"ऑटो रिक्षा उपलब्ध नाहीत; पर्यायी म्हणून {alt_exit_name} वरून {mode_name} उपलब्ध आहे."
        )
    return (
        f"Auto-rickshaws are unavailable; you can walk via {alt_exit_name}."
        if is_walk
        else f"Auto-rickshaws are unavailable; {mode_name} is available via {alt_exit_name}."
    )


def _format_explanation(
    lang: str,
    station_name: str,
    dest_name: str,
    platform: dict,
    exit_obj: dict,
    top_pick: dict | None,
    buffer_min: int,
    crowd_level: str,
    alternate: dict | None,
) -> str:
    p_id = platform.get("id", "")
    towards = platform.get("towards", "")
    exit_name = exit_obj.get("name", "")
    crowd_label = CROWD_LABELS.get(lang, CROWD_LABELS["en"]).get(crowd_level, crowd_level)

    if top_pick:
        mode_name = _mode_label(top_pick["mode"], lang)
        cost = top_pick["cost_inr"]
        if lang == "hi":
            base = (
                f"{station_name} से {dest_name} जाने के लिए प्लेटफॉर्म {p_id} ({towards} की ओर) से उतरें "
                f"और {exit_name} से बाहर निकलें। सबसे अच्छा विकल्प {mode_name} (₹{cost}) है। "
                f"भीड़ {crowd_label} है और कुल ट्रांसफर बफर {buffer_min} मिनट है।"
            )
        elif lang == "mr":
            base = (
                f"{station_name} वरून {dest_name} कडे जाण्यासाठी प्लॅटफॉर्म {p_id} ({towards} दिशेने) वर उतरा "
                f"आणि {exit_name} मधून बाहेर पडा. सर्वोत्तम पर्याय {mode_name} (₹{cost}) आहे. "
                f"गर्दी {crowd_label} असून एकूण ट्रान्सफर बफर {buffer_min} मिनिटे आहे."
            )
        else:
            base = (
                f"To reach {dest_name} from {station_name}, alight at Platform {p_id} (towards {towards}) "
                f"and take {exit_name}. Best last-mile option: {mode_name} (₹{cost}). "
                f"Crowd is {crowd_label} with a total transfer buffer of {buffer_min} min."
            )
    else:
        if lang == "hi":
            base = (
                f"{station_name} से {dest_name} जाने के लिए प्लेटफॉर्म {p_id} ({towards} की ओर) और "
                f"{exit_name} चुनें। इस एग्जिट पर कोई परिवहन विकल्प उपलब्ध नहीं है।"
            )
        elif lang == "mr":
            base = (
                f"{station_name} वरून {dest_name} साठी प्लॅटफॉर्म {p_id} ({towards} दिशेने) आणि "
                f"{exit_name} निवडा. या एक्झिटवर कोणताही वाहतूक पर्याय उपलब्ध नाही."
            )
        else:
            base = (
                f"To reach {dest_name} from {station_name}, use Platform {p_id} (towards {towards}) "
                f"and {exit_name}. No transport options are available at this exit."
            )

    if alternate and alternate.get("reason"):
        return f"{base} {alternate['reason']}"
    return base


def _find_destination_by_name(
    stations: list[dict],
    dest_name: str | None,
    station_obj: dict | None,
) -> tuple[dict, dict, str] | None:
    if not dest_name:
        return None
    target_norm = _normalize(dest_name)
    candidates = [station_obj] if station_obj is not None else stations
    for st in candidates:
        for dest in st.get("destinations", []):
            if _normalize(dest.get("name", "")) == target_norm:
                return st, dest, dest.get("name", "")
    return None


def build_recommendation(data: dict[str, Any], payload: dict[str, Any]) -> dict[str, Any]:
    """Compute last-mile commute recommendation from loaded transit.json data."""
    stations = data.get("stations", [])
    time_bands = data.get("time_bands", [])

    query = payload.get("query", "")
    if not _normalize(query):
        raise ValueError("Query must not be empty.")

    lang = (payload.get("language") or "en").lower()
    if lang not in ("en", "hi", "mr"):
        lang = "en"

    station_ref = payload.get("destination_station") or payload.get("station")
    station_obj = _find_station(stations, station_ref)
    if station_ref and station_obj is None:
        raise LookupError(f"Unknown station: {station_ref}")

    source_station_ref = payload.get("source_station")
    source_station_obj = _find_station(stations, source_station_ref)
    if source_station_ref and source_station_obj is None:
        raise LookupError(f"Unknown source station: {source_station_ref}")

    map_place = payload.get("map_place")
    if not isinstance(map_place, dict):
        map_place = None

    time_band = payload.get("time_band")
    if not time_band or (time_bands and time_band not in time_bands):
        time_band = time_bands[0] if time_bands else "midday"

    extracted = extract_query_intent(query, stations, lang, selected_station=station_obj)
    extraction_ok = extracted is not None

    if station_obj is None and extracted and extracted.get("station"):
        station_obj = _find_station(stations, extracted["station"])

    gemini_match = (
        _find_destination_by_name(stations, extracted.get("destination"), station_obj)
        if extracted
        else None
    )
    if gemini_match is not None:
        station_obj, destination, matched_term = gemini_match
    else:
        try:
            station_obj, destination, matched_term = _match_destination(stations, query, station_obj)
        except LookupError:
            if map_place is not None and station_obj is not None:
                exits_for_station = station_obj.get("exits", [])
                if not exits_for_station:
                    raise
                best_default_exit, _ = _select_best_open_exit(
                    station_obj,
                    exits_for_station,
                    station_obj.get("platforms", [{}])[0].get("id", ""),
                    time_band,
                    auto_unavailable=False,
                )
                destination = {
                    "id": "map_pin",
                    "name": map_place.get("name") or query.strip(),
                    "aliases": [],
                    "best_exit": best_default_exit["id"],
                    "distance_km": None,
                    "coords": {
                        "lat": map_place.get("lat"),
                        "lng": map_place.get("lng"),
                    },
                }
                matched_term = ""
            else:
                raise

    station_disruptions = station_obj.get("disruptions", {})
    req_disruptions = payload.get("disruptions") or {}
    if not isinstance(req_disruptions, dict):
        req_disruptions = {}

    auto_unavailable = bool(
        req_disruptions.get(
            "auto_unavailable",
            station_disruptions.get("auto_unavailable", False),
        )
    )
    raw_closed = req_disruptions.get(
        "closed_exits",
        station_disruptions.get("closed_exits", []),
    )
    closed_exits_set = {str(x).strip().upper() for x in (raw_closed or [])}

    extracted_prefs = (extracted or {}).get("preferences") or {}
    direction_hint = (
        payload.get("direction")
        or payload.get("towards")
        or payload.get("platform")
        or extracted_prefs.get("direction")
    )

    stops_count = None
    if source_station_obj is not None:
        src_idx = next(
            (i for i, s in enumerate(stations) if s.get("id") == source_station_obj.get("id")),
            None,
        )
        dst_idx = next(
            (i for i, s in enumerate(stations) if s.get("id") == station_obj.get("id")),
            None,
        )
        if src_idx is not None and dst_idx is not None:
            stops_count = abs(dst_idx - src_idx)
            if not direction_hint and src_idx != dst_idx:
                platforms = station_obj.get("platforms", [])
                if platforms:
                    target_platform = platforms[-1] if dst_idx > src_idx else platforms[0]
                    direction_hint = target_platform.get("id") or target_platform.get("towards")

    platform = _pick_platform(station_obj, query, matched_term, direction_hint)
    platform_id = platform.get("id", "")

    all_exits = station_obj.get("exits", [])
    open_exits = [ex for ex in all_exits if str(ex.get("id", "")).strip().upper() not in closed_exits_set]
    if not open_exits:
        raise ValueError(f"All exits at {station_obj.get('name')} are currently closed.")

    best_exit_id = str(destination.get("best_exit", "")).strip().upper()
    best_exit_obj = next(
        (ex for ex in all_exits if str(ex.get("id", "")).strip().upper() == best_exit_id),
        None,
    )
    best_exit_closed = best_exit_obj is None or best_exit_id in closed_exits_set

    if not best_exit_closed and best_exit_obj is not None:
        selected_exit = best_exit_obj
        options = _ranked_options_for_exit(station_obj, selected_exit["id"], time_band, auto_unavailable)
    else:
        selected_exit, options = _select_best_open_exit(
            station_obj,
            open_exits,
            platform_id,
            time_band,
            auto_unavailable,
        )

    selected_exit_id = selected_exit["id"]
    exit_walk_min = selected_exit.get("walk_min", {}).get(platform_id, 0)
    crowd_level = station_obj.get("crowd", {}).get(selected_exit_id, {}).get(time_band, "low")
    crowd_delay_min = CROWD_DELAY_MIN.get(crowd_level, 0)

    top_pick = options[0] if options else None
    transport_wait_min = top_pick["wait_min"] if top_pick else 0
    transfer_time_min = top_pick["time_min"] if top_pick else 0
    transfer_buffer_min = exit_walk_min + crowd_delay_min + transport_wait_min + transfer_time_min

    buffer_obj = {
        "transfer_buffer_min": transfer_buffer_min,
        "breakdown": {
            "exit_walk_min": exit_walk_min,
            "crowd_delay_min": crowd_delay_min,
            "transport_wait_min": transport_wait_min,
            "transfer_time_min": transfer_time_min,
        },
    }

    crowd_advisory = {
        "level": crowd_level,
        "delay_min": crowd_delay_min,
        "time_band": time_band,
        "message": _format_crowd_message(selected_exit["name"], crowd_level, crowd_delay_min, lang),
    }

    alternate = None
    if best_exit_closed or auto_unavailable:
        if best_exit_closed:
            alt_exit = selected_exit
            alt_transport = top_pick
        else:
            other_open = [ex for ex in open_exits if ex["id"] != selected_exit_id]
            if other_open:
                cand_exit, cand_opts = _select_best_open_exit(
                    station_obj,
                    other_open,
                    platform_id,
                    time_band,
                    auto_unavailable=True,
                    prefer_motorized=True,
                )
                if cand_opts:
                    alt_exit, alt_transport = cand_exit, cand_opts[0]
                else:
                    alt_exit, alt_transport = selected_exit, top_pick
            else:
                alt_exit, alt_transport = selected_exit, top_pick

        alt_walk = alt_exit.get("walk_min", {}).get(platform_id, 0)
        alt_mode = alt_transport["mode"] if alt_transport else "walk"
        alternate = {
            "exit": {
                "id": alt_exit["id"],
                "name": alt_exit["name"],
                "has_lift": alt_exit.get("has_lift", False),
                "walk_min": alt_walk,
            },
            "transport": alt_transport,
            "reason": _format_alternate_reason(
                best_exit_id=best_exit_id,
                best_exit_closed=best_exit_closed,
                auto_unavailable=auto_unavailable,
                alt_exit_name=alt_exit["name"],
                alt_mode=alt_mode,
                lang=lang,
            ),
        }

    exit_info = {
        "id": selected_exit["id"],
        "name": selected_exit["name"],
        "has_lift": selected_exit.get("has_lift", False),
        "walk_min": exit_walk_min,
        "is_best_exit": not best_exit_closed,
    }

    fallback_explanation = _format_explanation(
        lang=lang,
        station_name=station_obj.get("name", ""),
        dest_name=destination.get("name", ""),
        platform=platform,
        exit_obj=selected_exit,
        top_pick=top_pick,
        buffer_min=transfer_buffer_min,
        crowd_level=crowd_level,
        alternate=alternate,
    )

    computed_facts = {
        "station": station_obj.get("name"),
        "destination": destination.get("name"),
        "distance_km": destination.get("distance_km"),
        "time_band": time_band,
        "platform": platform,
        "exit": exit_info,
        "crowd_advisory": {
            "level": crowd_level,
            "delay_min": crowd_delay_min,
        },
        "top_pick": top_pick,
        "options": [
            {
                "mode": o["mode"],
                "cost_inr": o["cost_inr"],
                "time_min": o["time_min"],
                "wait_min": o["wait_min"],
                "availability": o["availability"],
                "score": o["score"],
            }
            for o in options
        ],
        "buffer": buffer_obj,
        "alternate": alternate,
    }
    gemini_explanation = generate_friendly_explanation(computed_facts, lang)
    explanation_ok = bool(gemini_explanation)
    explanation = gemini_explanation if explanation_ok else fallback_explanation
    source = "gemini" if (extraction_ok and explanation_ok) else "fallback"

    return {
        "source_station": (
            {
                "id": source_station_obj.get("id"),
                "name": source_station_obj.get("name"),
            }
            if source_station_obj is not None
            else None
        ),
        "stops_count": stops_count,
        "station": {
            "id": station_obj.get("id"),
            "name": station_obj.get("name"),
        },
        "destination": destination,
        "time_band": time_band,
        "language": lang,
        "platform": platform,
        "exit": exit_info,
        "crowd_advisory": crowd_advisory,
        "options": options,
        "top_pick": top_pick,
        "buffer": buffer_obj,
        "alternate": alternate,
        "explanation": explanation,
        "source": source,
        "extracted": extracted,
    }
