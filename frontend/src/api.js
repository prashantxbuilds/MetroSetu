const ENV_API_BASE = import.meta.env.VITE_API_BASE_URL;
const DEFAULT_API_BASE =
  ENV_API_BASE !== undefined
    ? ENV_API_BASE.replace(/\/$/, "")
    : typeof window !== "undefined" &&
      !["127.0.0.1", "localhost"].includes(window.location.hostname)
    ? ""
    : "http://127.0.0.1:8000";

const STORAGE_KEY = "metrosetu_api_base_url";

export function getApiBaseUrl() {
  if (typeof window !== "undefined") {
    const paramUrl = new URLSearchParams(window.location.search).get("api");
    if (paramUrl) {
      const cleaned = paramUrl.trim().replace(/\/$/, "");
      if (cleaned) {
        window.localStorage.setItem(STORAGE_KEY, cleaned);
        return cleaned;
      }
    }
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved) return saved.trim().replace(/\/$/, "");
  }
  return DEFAULT_API_BASE;
}

export function setApiBaseUrl(url) {
  if (typeof window === "undefined") return;
  const cleaned = (url || "").trim().replace(/\/$/, "");
  if (cleaned) {
    window.localStorage.setItem(STORAGE_KEY, cleaned);
  } else {
    window.localStorage.removeItem(STORAGE_KEY);
  }
}

const OSM_CACHE = new Map();

export async function fetchStations() {
  const response = await fetch(`${getApiBaseUrl()}/api/stations`, {
    method: "GET",
    headers: {
      Accept: "application/json",
    },
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(data?.error || `HTTP ${response.status}`);
  }
  return data;
}

export async function fetchRecommendation({
  query,
  language,
  sourceStation,
  destinationStation,
  station,
  timeBand,
  disruptions,
  mapPlace,
}) {
  const destRef = destinationStation || station;
  const response = await fetch(`${getApiBaseUrl()}/api/recommend`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      query,
      language,
      source_station: sourceStation || undefined,
      destination_station: destRef || undefined,
      station: destRef || undefined,
      time_band: timeBand,
      disruptions,
      map_place: mapPlace || undefined,
    }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const err = new Error(data?.error || `HTTP ${response.status}`);
    err.status = response.status;
    throw err;
  }
  return data;
}

export async function resolvePlaceSuggestions({ query, station, language }) {
  const response = await fetch(`${getApiBaseUrl()}/api/resolve-place`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      query,
      station: station || undefined,
      language,
    }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(data?.error || `HTTP ${response.status}`);
  }
  return data;
}

export async function askCommuteAssistant({
  message,
  language,
  sourceStation,
  destinationStation,
  timeBand,
  disruptions,
  history,
}) {
  const response = await fetch(`${getApiBaseUrl()}/api/assistant`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      message,
      language,
      source_station: sourceStation || undefined,
      destination_station: destinationStation || undefined,
      time_band: timeBand,
      disruptions,
      history,
    }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(data?.error || `HTTP ${response.status}`);
  }
  return data;
}

export async function geocodeOsmPlace(queryText) {
  const key = (queryText || "").trim().toLowerCase();
  if (!key) return null;
  if (OSM_CACHE.has(key)) return OSM_CACHE.get(key);
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(
        queryText
      )}`,
      { headers: { Accept: "application/json" } }
    );
    if (!res.ok) return null;
    const rows = await res.json();
    if (!Array.isArray(rows) || rows.length === 0) return null;
    const item = {
      lat: parseFloat(rows[0].lat),
      lng: parseFloat(rows[0].lon),
      displayName: rows[0].display_name,
    };
    OSM_CACHE.set(key, item);
    return item;
  } catch {
    return null;
  }
}

export async function reverseGeocodeOsmPlace(lat, lng) {
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}`,
      { headers: { Accept: "application/json" } }
    );
    if (!res.ok) return null;
    const data = await res.json();
    const addr = data?.address || {};
    const shortName =
      data?.name ||
      addr.amenity ||
      addr.building ||
      addr.road ||
      addr.suburb ||
      addr.neighbourhood ||
      data?.display_name?.split(",")?.slice(0, 2)?.join(", ");
    return shortName || null;
  } catch {
    return null;
  }
}
