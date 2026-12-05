import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import { Crosshair, MapPin, Search } from "lucide-react";
import { geocodeOsmPlace, reverseGeocodeOsmPlace } from "../api";

const DEFAULT_CENTER = [18.5204, 73.8567];

function createSvgPin(colorHex, labelText = "") {
  const safeLabel = labelText
    ? `<span style="margin-top:2px;background:#0f172a;color:#fff;font-size:10px;font-weight:700;padding:1px 6px;border-radius:999px;white-space:nowrap;box-shadow:0 1px 3px rgba(0,0,0,0.25);">${labelText}</span>`
    : "";
  return L.divIcon({
    className: "metrosetu-pin",
    html: `<div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-90%);">
      <svg width="28" height="34" viewBox="0 0 28 34" fill="none" xmlns="http://www.w3.org/2000/svg">
        <path d="M14 0C6.27 0 0 6.27 0 14C0 24.5 14 34 14 34C14 34 28 24.5 28 14C28 6.27 21.73 0 14 0Z" fill="${colorHex}"/>
        <circle cx="14" cy="13.5" r="5.5" fill="white"/>
      </svg>
      ${safeLabel}
    </div>`,
    iconSize: [28, 34],
    iconAnchor: [0, 0],
  });
}

export function MapPicker({
  destinationStation,
  selectedPlace,
  onSelectPlace,
  t,
}) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const stationLayerRef = useRef(null);
  const selectedLayerRef = useRef(null);
  const onSelectPlaceRef = useRef(onSelectPlace);
  onSelectPlaceRef.current = onSelectPlace;

  const [mapSearch, setMapSearch] = useState("");
  const [searchingMap, setSearchingMap] = useState(false);

  // Initialize Leaflet OpenStreetMap once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: DEFAULT_CENTER,
      zoom: 13,
      zoomControl: true,
    });

    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap contributors",
      maxZoom: 19,
    }).addTo(map);

    stationLayerRef.current = L.layerGroup().addTo(map);
    selectedLayerRef.current = L.layerGroup().addTo(map);

    map.on("click", async (e) => {
      const { lat, lng } = e.latlng;
      const fallbackLabel = `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
      onSelectPlaceRef.current({
        name: fallbackLabel,
        lat,
        lng,
        resolving: true,
      });
      const resolved = await reverseGeocodeOsmPlace(lat, lng);
      onSelectPlaceRef.current({
        name: resolved || fallbackLabel,
        lat,
        lng,
        resolving: false,
      });
    });

    mapRef.current = map;

    const ro = new ResizeObserver(() => {
      map.invalidateSize();
    });
    ro.observe(containerRef.current);

    return () => {
      ro.disconnect();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Geocode destination station & its API destinations on OpenStreetMap
  useEffect(() => {
    const map = mapRef.current;
    const layer = stationLayerRef.current;
    if (!map || !layer || !destinationStation) return;

    let cancelled = false;
    layer.clearLayers();

    (async () => {
      const stationGeo = await geocodeOsmPlace(`${destinationStation.name} Metro Station Pune`);
      const fallbackStationGeo =
        stationGeo || (await geocodeOsmPlace(`${destinationStation.name} Pune`));
      if (cancelled) return;

      if (fallbackStationGeo) {
        const stMarker = L.marker([fallbackStationGeo.lat, fallbackStationGeo.lng], {
          icon: createSvgPin("#0f766e", destinationStation.name),
        });
        stMarker.addTo(layer);
        map.setView([fallbackStationGeo.lat, fallbackStationGeo.lng], 14, { animate: true });
      }

      const destinations = destinationStation.destinations || [];
      for (const dest of destinations) {
        const geo = await geocodeOsmPlace(`${dest.name} Pune`);
        if (cancelled || !geo) continue;
        const marker = L.marker([geo.lat, geo.lng], {
          icon: createSvgPin("#ea580c", dest.name),
        });
        marker.on("click", (ev) => {
          L.DomEvent.stopPropagation(ev);
          onSelectPlaceRef.current({
            name: dest.name,
            lat: geo.lat,
            lng: geo.lng,
            fromApiDestination: true,
          });
        });
        marker.addTo(layer);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [destinationStation]);

  // Render active selected pin on OpenStreetMap
  useEffect(() => {
    const map = mapRef.current;
    const layer = selectedLayerRef.current;
    if (!map || !layer) return;

    layer.clearLayers();
    if (selectedPlace?.lat != null && selectedPlace?.lng != null) {
      const pin = L.marker([selectedPlace.lat, selectedPlace.lng], {
        icon: createSvgPin("#d97706", selectedPlace.name),
      });
      pin.addTo(layer);
      map.setView([selectedPlace.lat, selectedPlace.lng], Math.max(map.getZoom(), 15), {
        animate: true,
      });
    }
  }, [selectedPlace]);

  const handleOsmSearch = async (e) => {
    e.preventDefault();
    const q = mapSearch.trim();
    if (!q) return;
    setSearchingMap(true);
    try {
      const geo = await geocodeOsmPlace(`${q} ${destinationStation?.name || ""} Pune`);
      if (geo) {
        const shortLabel = geo.displayName?.split(",")?.slice(0, 2)?.join(", ") || q;
        onSelectPlace({
          name: q,
          displayName: shortLabel,
          lat: geo.lat,
          lng: geo.lng,
        });
      }
    } finally {
      setSearchingMap(false);
    }
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-stone-50/70">
        <div className="flex items-center gap-2 min-w-0">
          <MapPin className="w-4 h-4 text-teal-700 shrink-0" />
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-slate-900">{t.mapTitle}</h3>
            <p className="text-[11px] text-slate-500 truncate">{t.mapSubtitle}</p>
          </div>
        </div>

        <form onSubmit={handleOsmSearch} className="flex items-center gap-1.5 w-full sm:w-auto">
          <div className="relative flex-1 sm:w-48">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={mapSearch}
              onChange={(e) => setMapSearch(e.target.value)}
              placeholder={t.mapSearchPlaceholder}
              className="w-full h-8 pl-8 pr-2.5 text-xs rounded-lg border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>
          <button
            type="submit"
            disabled={searchingMap}
            className="h-8 px-2.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-60 cursor-pointer shrink-0"
          >
            {searchingMap ? "..." : t.mapLocateBtn}
          </button>
        </form>
      </div>

      <div className="relative">
        <div ref={containerRef} className="w-full h-64 sm:h-80 bg-slate-100" />
        <div className="pointer-events-none absolute bottom-2 left-2 z-[400] bg-white/95 backdrop-blur-sm border border-slate-200 rounded-lg px-2.5 py-1 text-[11px] font-medium text-slate-700 shadow-sm flex items-center gap-1.5 max-w-[calc(100%-1rem)]">
          <Crosshair className="w-3.5 h-3.5 text-orange-600 shrink-0" />
          <span className="truncate">
            {selectedPlace?.name
              ? `${t.mapSelectedLabel}: ${selectedPlace.name}`
              : t.mapClickHint}
          </span>
        </div>
      </div>
    </div>
  );
}
