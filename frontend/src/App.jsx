import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  ArrowUpDown,
  AudioLines,
  Compass,
  Home,
  Map as MapIcon,
  MapPin,
  Play,
  Search,
  ShieldAlert,
  Sparkles,
  Square,
  TrainFront,
  Zap,
} from "lucide-react";
import {
  fetchRecommendation,
  fetchStations,
  geocodeOsmPlace,
  getApiBaseUrl,
  resolvePlaceSuggestions,
  setApiBaseUrl,
} from "./api";
import { LANGUAGES, TRANSLATIONS, formatTimeBand } from "./i18n";
import { InputSkeleton, ResultSkeleton } from "./components/LoadingSkeleton";
import { MapPicker } from "./components/MapPicker";
import { ResultCards } from "./components/ResultCards";
import { StationGuide } from "./components/StationGuide";
import { VoiceAssistant } from "./components/VoiceAssistant";

export default function App() {
  const [language, setLanguage] = useState("en");
  const t = TRANSLATIONS[language] || TRANSLATIONS.en;

  // Start on the Landing page first; inner pages open via tabs or CTAs
  const [activePage, setActivePage] = useState("landing");

  const [stationsData, setStationsData] = useState(null);
  const [stationsLoading, setStationsLoading] = useState(true);
  const [stationsError, setStationsError] = useState("");
  const [apiUrlInput, setApiUrlInput] = useState(() => getApiBaseUrl());

  const [sourceStationId, setSourceStationId] = useState("");
  const [destStationId, setDestStationId] = useState("");
  const [timeBand, setTimeBand] = useState("");
  const [query, setQuery] = useState("");
  const [selectedMapPlace, setSelectedMapPlace] = useState(null);

  const [placeSuggestions, setPlaceSuggestions] = useState([]);
  const [identifyingPlaces, setIdentifyingPlaces] = useState(false);
  const [suggestionsSource, setSuggestionsSource] = useState("");

  const [autoUnavailable, setAutoUnavailable] = useState(false);
  const [closedExitId, setClosedExitId] = useState("");

  const [result, setResult] = useState(null);
  const [loadingRecommend, setLoadingRecommend] = useState(false);
  const [recommendError, setRecommendError] = useState("");

  const [tourRunning, setTourRunning] = useState(false);
  const [tourStep, setTourStep] = useState(0);

  const lastSubmittedQueryRef = useRef("");
  const tourRunIdRef = useRef(0);

  const loadStations = useCallback(async () => {
    setStationsLoading(true);
    setStationsError("");
    try {
      const data = await fetchStations();
      setStationsData(data);
      const list = data.stations || [];
      const firstStation = list[0];
      const secondStation = list[1] || list[0];
      const defaultBand = data.time_bands?.[0] || "";
      setSourceStationId((prev) => prev || firstStation?.id || "");
      setDestStationId((prev) => prev || secondStation?.id || "");
      setTimeBand((prev) => prev || defaultBand);
    } catch {
      setStationsError("load_failed");
    } finally {
      setStationsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadStations();
  }, [loadStations]);

  const stations = stationsData?.stations || [];
  const timeBands = stationsData?.time_bands || [];

  const destinationStation = useMemo(
    () => stations.find((s) => s.id === destStationId) || stations[0] || null,
    [stations, destStationId]
  );

  const corridorStats = useMemo(() => {
    let exits = 0;
    let lifts = 0;
    let landmarks = 0;
    for (const st of stations) {
      const stExits = st.exits || [];
      exits += stExits.length;
      lifts += stExits.filter((e) => e.has_lift).length;
      landmarks += (st.destinations || []).length;
    }
    return {
      stationsCount: stations.length,
      exitsCount: exits,
      liftsCount: lifts,
      landmarksCount: landmarks,
    };
  }, [stations]);

  const runRecommend = useCallback(
    async ({
      nextQuery = query,
      nextSourceStation = sourceStationId,
      nextDestStation = destStationId,
      nextTimeBand = timeBand,
      nextLanguage = language,
      nextAutoUnavailable = autoUnavailable,
      nextClosedExitId = closedExitId,
      nextMapPlace = selectedMapPlace,
    } = {}) => {
      const trimmed = nextQuery.trim();
      if (!trimmed) {
        setRecommendError(t.errorEmptyQuery);
        return;
      }

      setLoadingRecommend(true);
      setRecommendError("");
      lastSubmittedQueryRef.current = trimmed;

      try {
        const data = await fetchRecommendation({
          query: trimmed,
          language: nextLanguage,
          sourceStation: nextSourceStation,
          destinationStation: nextDestStation,
          timeBand: nextTimeBand,
          disruptions: {
            auto_unavailable: nextAutoUnavailable,
            closed_exits: nextClosedExitId ? [nextClosedExitId] : [],
          },
          mapPlace: nextMapPlace,
        });
        setResult(data);
        if (data?.station?.id && data.station.id !== nextDestStation) {
          setDestStationId(data.station.id);
        }
      } catch (err) {
        setResult(null);
        setRecommendError(err.message || t.errorRecommendGeneric);
      } finally {
        setLoadingRecommend(false);
      }
    },
    [
      query,
      sourceStationId,
      destStationId,
      timeBand,
      language,
      autoUnavailable,
      closedExitId,
      selectedMapPlace,
      t.errorEmptyQuery,
      t.errorRecommendGeneric,
    ]
  );

  const handleIdentifyPlaces = async () => {
    const trimmed = query.trim();
    if (!trimmed) {
      setRecommendError(t.errorEmptyQuery);
      return;
    }
    setRecommendError("");
    setIdentifyingPlaces(true);
    try {
      const resp = await resolvePlaceSuggestions({
        query: trimmed,
        station: destStationId,
        language,
      });
      setPlaceSuggestions(resp.suggestions || []);
      setSuggestionsSource(resp.source || "");
    } catch {
      setPlaceSuggestions([]);
    } finally {
      setIdentifyingPlaces(false);
    }
  };

  const handleSelectSuggestion = async (suggestion) => {
    const targetStationId = suggestion.matched_station_id || destStationId;
    if (suggestion.matched_station_id && suggestion.matched_station_id !== destStationId) {
      setDestStationId(suggestion.matched_station_id);
    }

    setQuery(suggestion.label);
    setPlaceSuggestions([]);
    setRecommendError("");
    setResult(null);

    const targetStationName =
      stations.find((s) => s.id === targetStationId)?.name || destinationStation?.name || "";

    const geo =
      (await geocodeOsmPlace(suggestion.osm_query)) ||
      (await geocodeOsmPlace(`${suggestion.label} ${targetStationName} Pune`)) ||
      (await geocodeOsmPlace(`${targetStationName} Pune`));

    setSelectedMapPlace({
      name: suggestion.label,
      lat: geo?.lat ?? null,
      lng: geo?.lng ?? null,
      matchedDestination: suggestion.matched_destination || null,
    });
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    setPlaceSuggestions([]);
    runRecommend();
  };

  const handleSourceChange = (newId) => {
    setSourceStationId(newId);
    if (lastSubmittedQueryRef.current && result) {
      runRecommend({
        nextQuery: lastSubmittedQueryRef.current,
        nextSourceStation: newId,
      });
    }
  };

  const handleDestStationChange = (newId) => {
    setDestStationId(newId);
    setQuery("");
    setSelectedMapPlace(null);
    setPlaceSuggestions([]);
    setResult(null);
    setRecommendError("");
    setClosedExitId("");
    lastSubmittedQueryRef.current = "";
  };

  const handleSwapStations = () => {
    if (!sourceStationId || !destStationId) return;
    const oldSrc = sourceStationId;
    const oldDst = destStationId;
    setSourceStationId(oldDst);
    setDestStationId(oldSrc);
    setSelectedMapPlace(null);
    setPlaceSuggestions([]);
    setResult(null);
    setRecommendError("");
    setClosedExitId("");
    lastSubmittedQueryRef.current = "";
  };

  const handleMapSelectPlace = (place) => {
    setSelectedMapPlace(place);
    setQuery(place.name);
    setPlaceSuggestions([]);
    setRecommendError("");
  };

  const handleToggleAutoUnavailable = () => {
    const nextVal = !autoUnavailable;
    setAutoUnavailable(nextVal);
    if (result && (lastSubmittedQueryRef.current || query.trim())) {
      runRecommend({
        nextQuery: lastSubmittedQueryRef.current || query,
        nextAutoUnavailable: nextVal,
      });
    }
  };

  const handleToggleExitClosed = () => {
    const isCurrentlyClosed = Boolean(closedExitId);
    let nextClosedId = "";
    if (!isCurrentlyClosed) {
      nextClosedId =
        result?.destination?.best_exit ||
        result?.exit?.id ||
        destinationStation?.destinations?.[0]?.best_exit ||
        destinationStation?.exits?.[0]?.id ||
        "";
    }
    setClosedExitId(nextClosedId);

    if (result && (lastSubmittedQueryRef.current || query.trim())) {
      runRecommend({
        nextQuery: lastSubmittedQueryRef.current || query,
        nextClosedExitId: nextClosedId,
      });
    }
  };

  const handleLanguageChange = (newLang) => {
    setLanguage(newLang);
    if (result && lastSubmittedQueryRef.current) {
      runRecommend({
        nextQuery: lastSubmittedQueryRef.current,
        nextLanguage: newLang,
      });
    }
  };

  const handleTimeBandChange = (newBand) => {
    setTimeBand(newBand);
    if (result && lastSubmittedQueryRef.current) {
      runRecommend({
        nextQuery: lastSubmittedQueryRef.current,
        nextTimeBand: newBand,
      });
    }
  };

  const handleOpenRouteFromAssistant = async (routeObj) => {
    setActivePage("planner");
    setResult(routeObj);
    if (routeObj?.source_station?.id) setSourceStationId(routeObj.source_station.id);
    if (routeObj?.station?.id) setDestStationId(routeObj.station.id);
    if (routeObj?.destination?.name) {
      setQuery(routeObj.destination.name);
      lastSubmittedQueryRef.current = routeObj.destination.name;
      const geo = await geocodeOsmPlace(
        `${routeObj.destination.name} ${routeObj.station?.name || ""} Pune`
      );
      if (geo) {
        setSelectedMapPlace({
          name: routeObj.destination.name,
          lat: geo.lat,
          lng: geo.lng,
        });
      }
    }
  };

  const handlePickStationLandmark = async (st, dest) => {
    setActivePage("planner");
    setDestStationId(st.id);
    setQuery(dest.name);
    setResult(null);
    setRecommendError("");
    const geo = await geocodeOsmPlace(`${dest.name} ${st.name} Pune`);
    setSelectedMapPlace({
      name: dest.name,
      lat: geo?.lat ?? null,
      lng: geo?.lng ?? null,
    });
  };

  const tourSteps = useMemo(() => {
    if (stations.length === 0) return [];
    const steps = [];
    for (let i = 0; i < 3; i += 1) {
      const dst = stations[i % stations.length];
      const src = stations[(i + 1) % stations.length];
      const destList = dst?.destinations || [];
      const dest = destList[i % (destList.length || 1)] || destList[0];
      if (!dst || !dest) continue;
      const band = timeBands[i % (timeBands.length || 1)] || timeBand;
      const withDisruption = i === 2;
      steps.push({
        sourceStationId: src?.id || dst.id,
        destStationId: dst.id,
        destName: dst.name,
        query: dest.name,
        timeBand: band,
        autoUnavailable: withDisruption,
        closedExitId: withDisruption ? dest.best_exit || "" : "",
      });
    }
    return steps;
  }, [stations, timeBands, timeBand]);

  const stopTour = useCallback(() => {
    tourRunIdRef.current += 1;
    setTourRunning(false);
    setTourStep(0);
  }, []);

  const handleGuidedTour = async () => {
    if (tourRunning) {
      stopTour();
      return;
    }
    if (tourSteps.length === 0) return;

    setActivePage("planner");
    const runId = tourRunIdRef.current + 1;
    tourRunIdRef.current = runId;
    setTourRunning(true);

    for (let i = 0; i < tourSteps.length; i += 1) {
      if (tourRunIdRef.current !== runId) break;
      const step = tourSteps[i];
      setTourStep(i + 1);
      setSourceStationId(step.sourceStationId);
      setDestStationId(step.destStationId);
      setTimeBand(step.timeBand);
      setQuery(step.query);
      setPlaceSuggestions([]);
      setAutoUnavailable(step.autoUnavailable);
      setClosedExitId(step.closedExitId);

      const geo = await geocodeOsmPlace(`${step.query} ${step.destName} Pune`);
      const pin = geo ? { name: step.query, lat: geo.lat, lng: geo.lng } : null;
      setSelectedMapPlace(pin);

      await runRecommend({
        nextQuery: step.query,
        nextSourceStation: step.sourceStationId,
        nextDestStation: step.destStationId,
        nextTimeBand: step.timeBand,
        nextAutoUnavailable: step.autoUnavailable,
        nextClosedExitId: step.closedExitId,
        nextMapPlace: pin,
      });

      if (tourRunIdRef.current !== runId) break;
      if (i < tourSteps.length - 1) {
        await new Promise((resolve) => setTimeout(resolve, 3000));
      }
    }

    if (tourRunIdRef.current === runId) {
      setTourRunning(false);
      setTourStep(0);
    }
  };

  const navItems = [
    { id: "landing", label: t.tabLanding, icon: Home },
    { id: "planner", label: t.tabHome, icon: MapIcon },
    { id: "assistant", label: t.tabAssistant, icon: AudioLines },
    { id: "guide", label: t.tabGuide, icon: Compass },
  ];

  return (
    <div className="min-h-screen bg-stone-50 text-slate-900 flex flex-col">
      {/* Unified Sticky Header + Aligned Navigation Tabs */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="h-16 flex items-center justify-between gap-3">
            {/* Brand */}
            <button
              type="button"
              onClick={() => setActivePage("landing")}
              className="flex items-center gap-2.5 min-w-0 cursor-pointer text-left"
            >
              <div className="w-9 h-9 rounded-lg bg-teal-800 flex items-center justify-center shrink-0">
                <TrainFront className="w-5 h-5 text-orange-400" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-base sm:text-lg font-extrabold tracking-tight text-slate-900">
                    {t.appName}
                  </span>
                  <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-orange-50 text-orange-800 border border-orange-200 shrink-0">
                    {t.sampleData}
                  </span>
                </div>
              </div>
            </button>

            {/* Desktop Centered Tabs */}
            <nav
              className="hidden md:flex items-center gap-1 bg-stone-100 p-1 rounded-xl border border-slate-200"
              aria-label="Primary navigation"
            >
              {navItems.map((tab) => {
                const Icon = tab.icon;
                const active = activePage === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActivePage(tab.id)}
                    className={`h-9 px-3.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
                      active
                        ? "bg-white text-teal-900 shadow-xs border border-slate-200/80"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    <Icon
                      className={`w-3.5 h-3.5 shrink-0 ${
                        active ? "text-orange-600" : "text-slate-400"
                      }`}
                    />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </nav>

            {/* Right Actions */}
            <div className="flex items-center gap-2 shrink-0">
              {tourSteps.length > 0 && (
                <button
                  type="button"
                  onClick={handleGuidedTour}
                  className={`h-9 px-2.5 sm:px-3 rounded-lg text-xs font-bold border inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    tourRunning
                      ? "bg-orange-600 text-white border-orange-600"
                      : "bg-stone-100 text-slate-800 border-slate-200 hover:bg-stone-200"
                  }`}
                >
                  {tourRunning ? (
                    <>
                      <Square className="w-3 h-3 fill-current" />
                      <span>
                        {tourStep}/{tourSteps.length}
                      </span>
                    </>
                  ) : (
                    <>
                      <Play className="w-3 h-3 fill-current text-orange-600" />
                      <span className="hidden sm:inline">{t.guidedTour}</span>
                    </>
                  )}
                </button>
              )}

              <div
                className="inline-flex rounded-lg bg-stone-100 p-0.5 border border-slate-200"
                role="group"
                aria-label="Language"
              >
                {LANGUAGES.map((lang) => {
                  const active = language === lang.code;
                  return (
                    <button
                      key={lang.code}
                      type="button"
                      onClick={() => handleLanguageChange(lang.code)}
                      className={`px-2 py-1 text-xs font-bold rounded-md transition-colors cursor-pointer ${
                        active
                          ? "bg-teal-800 text-white"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      {lang.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Mobile Aligned Tab Bar (4 equal columns, zero overflow at 390px) */}
          <nav
            className="md:hidden grid grid-cols-4 gap-1 py-2 border-t border-slate-100"
            aria-label="Mobile navigation"
          >
            {navItems.map((tab) => {
              const Icon = tab.icon;
              const active = activePage === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActivePage(tab.id)}
                  className={`py-1.5 px-1 rounded-lg text-[11px] font-bold flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer min-w-0 ${
                    active
                      ? "bg-teal-800 text-white"
                      : "bg-stone-100 text-slate-600"
                  }`}
                >
                  <Icon
                    className={`w-3.5 h-3.5 shrink-0 ${
                      active ? "text-orange-400" : "text-slate-500"
                    }`}
                  />
                  <span className="truncate w-full text-center leading-tight">
                    {tab.label}
                  </span>
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      {/* Main Content Container */}
      <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
        {stationsLoading ? (
          <div className="max-w-xl mx-auto">
            <InputSkeleton />
          </div>
        ) : stationsError ? (
          <div className="max-w-xl mx-auto bg-rose-50 border border-rose-200 rounded-2xl p-5 space-y-3">
            <div className="flex items-start gap-3">
              <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
              <p className="text-sm font-medium text-rose-900">{t.errorStationsLoad}</p>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setApiBaseUrl(apiUrlInput);
                loadStations();
              }}
              className="flex flex-col sm:flex-row gap-2 pl-0 sm:pl-8"
            >
              <input
                type="url"
                value={apiUrlInput}
                onChange={(e) => setApiUrlInput(e.target.value)}
                placeholder={t.backendUrlPlaceholder}
                aria-label={t.backendUrlLabel}
                className="flex-1 h-9 px-3 rounded-lg border border-rose-200 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
              <button
                type="submit"
                className="h-9 px-3.5 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 cursor-pointer shrink-0"
              >
                {t.connectRetry}
              </button>
            </form>
          </div>
        ) : activePage === "landing" ? (
          /* ================= LANDING PAGE ================= */
          <div className="space-y-8">
            {/* Hero Section */}
            <section className="bg-teal-900 text-white rounded-3xl border border-teal-950 shadow-sm p-6 sm:p-8 lg:p-10">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
                <div className="lg:col-span-7 space-y-4 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-teal-200">
                    {stationsData?.line && (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-teal-800 border border-teal-700 text-teal-100">
                        <span className="w-2 h-2 rounded-full bg-orange-400" />
                        {stationsData.line}
                      </span>
                    )}
                    <span>{t.subtitle}</span>
                  </div>

                  <h1 className="text-2xl sm:text-4xl font-extrabold tracking-tight leading-tight text-white">
                    {t.heroTitle}
                  </h1>
                  <p className="text-sm sm:text-base text-teal-100/90 leading-relaxed max-w-2xl">
                    {t.heroDesc}
                  </p>

                  <div className="pt-2 flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setActivePage("planner")}
                      className="h-11 px-5 rounded-xl bg-orange-500 hover:bg-orange-600 text-white font-bold text-sm inline-flex items-center gap-2 transition-colors cursor-pointer"
                    >
                      <span>{t.startPlanningCta}</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() => setActivePage("assistant")}
                      className="h-11 px-5 rounded-xl bg-teal-800 hover:bg-teal-700 text-white border border-teal-600 font-bold text-sm inline-flex items-center gap-2 transition-colors cursor-pointer"
                    >
                      <AudioLines className="w-4 h-4 text-orange-300" />
                      <span>{t.openAssistantCta}</span>
                    </button>
                  </div>
                </div>

                {/* Live Corridor Summary Card */}
                <div className="lg:col-span-5 bg-teal-950/70 border border-teal-800 rounded-2xl p-5 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-bold uppercase tracking-wider text-orange-300">
                      {t.landingLiveLineTitle}
                    </p>
                    <span className="text-[11px] font-semibold text-teal-200">
                      {stationsData?.line}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    {stations.map((st, idx) => (
                      <div key={st.id} className="flex items-center gap-1.5">
                        <span className="px-2.5 py-1 rounded-lg bg-teal-900 border border-teal-700 font-semibold text-white">
                          {st.name}
                        </span>
                        {idx < stations.length - 1 && (
                          <span className="text-orange-400 font-bold">→</span>
                        )}
                      </div>
                    ))}
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 pt-1">
                    <div className="rounded-xl bg-teal-900/70 border border-teal-800 p-3">
                      <p className="text-xl font-extrabold text-white">
                        {corridorStats.stationsCount}
                      </p>
                      <p className="text-[11px] text-teal-200">{t.landingStationsCount}</p>
                    </div>
                    <div className="rounded-xl bg-teal-900/70 border border-teal-800 p-3">
                      <p className="text-xl font-extrabold text-white">
                        {corridorStats.exitsCount}
                      </p>
                      <p className="text-[11px] text-teal-200">{t.landingExitsCount}</p>
                    </div>
                    <div className="rounded-xl bg-teal-900/70 border border-teal-800 p-3">
                      <p className="text-xl font-extrabold text-orange-300">
                        {corridorStats.liftsCount}
                      </p>
                      <p className="text-[11px] text-teal-200">{t.landingLiftsCount}</p>
                    </div>
                    <div className="rounded-xl bg-teal-900/70 border border-teal-800 p-3">
                      <p className="text-xl font-extrabold text-white">
                        {corridorStats.landmarksCount}
                      </p>
                      <p className="text-[11px] text-teal-200">{t.landingLandmarksCount}</p>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {/* Equal-Height 3 Feature Cards */}
            <section className="grid grid-cols-1 md:grid-cols-3 gap-5 items-stretch">
              <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs flex flex-col justify-between h-full">
                <div className="space-y-3">
                  <div className="w-10 h-10 rounded-xl bg-teal-50 border border-teal-200 flex items-center justify-center text-teal-800">
                    <MapIcon className="w-5 h-5" />
                  </div>
                  <h2 className="text-base font-bold text-slate-900">
                    {t.heroFeature1Title}
                  </h2>
                  <p className="text-sm text-slate-600 leading-relaxed">
                    {t.heroFeature1Desc}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActivePage("planner")}
                  className="mt-5 inline-flex items-center gap-1.5 text-xs font-bold text-teal-800 hover:text-orange-600 cursor-pointer"
                >
                  <span>{t.startPlanningCta}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs flex flex-col justify-between h-full">
                <div className="space-y-3">
                  <div className="w-10 h-10 rounded-xl bg-orange-50 border border-orange-200 flex items-center justify-center text-orange-700">
                    <AudioLines className="w-5 h-5" />
                  </div>
                  <h2 className="text-base font-bold text-slate-900">
                    {t.heroFeature3Title}
                  </h2>
                  <p className="text-sm text-slate-600 leading-relaxed">
                    {t.heroFeature3Desc}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActivePage("assistant")}
                  className="mt-5 inline-flex items-center gap-1.5 text-xs font-bold text-teal-800 hover:text-orange-600 cursor-pointer"
                >
                  <span>{t.openAssistantCta}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs flex flex-col justify-between h-full">
                <div className="space-y-3">
                  <div className="w-10 h-10 rounded-xl bg-stone-100 border border-slate-200 flex items-center justify-center text-slate-800">
                    <Compass className="w-5 h-5" />
                  </div>
                  <h2 className="text-base font-bold text-slate-900">
                    {t.heroFeature2Title}
                  </h2>
                  <p className="text-sm text-slate-600 leading-relaxed">
                    {t.heroFeature2Desc}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActivePage("guide")}
                  className="mt-5 inline-flex items-center gap-1.5 text-xs font-bold text-teal-800 hover:text-orange-600 cursor-pointer"
                >
                  <span>{t.openGuideCta}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </section>

            {/* How It Works 3-Step Strip */}
            <section className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-4">
              <h2 className="text-base font-bold text-slate-900">{t.landingHowTitle}</h2>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-stretch">
                {[
                  { title: t.landingStep1Title, desc: t.landingStep1Desc },
                  { title: t.landingStep2Title, desc: t.landingStep2Desc },
                  { title: t.landingStep3Title, desc: t.landingStep3Desc },
                ].map((step) => (
                  <div
                    key={step.title}
                    className="rounded-xl bg-stone-50 border border-slate-200 p-4 space-y-1.5 h-full"
                  >
                    <h3 className="text-sm font-bold text-teal-900">{step.title}</h3>
                    <p className="text-xs text-slate-600 leading-relaxed">{step.desc}</p>
                  </div>
                ))}
              </div>
            </section>
          </div>
        ) : activePage === "planner" ? (
          /* ================= ROUTE PLANNER PAGE ================= */
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left Column: Perfectly Aligned Inputs + Disruptions */}
            <div className="lg:col-span-5 space-y-5 min-w-0">
              <form
                onSubmit={handleSubmit}
                className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-4"
              >
                {/* Stacked Metro Station Journey Box (cleanly aligned in all languages) */}
                <div className="rounded-xl bg-stone-50 border border-slate-200 p-3.5 space-y-3">
                  <div>
                    <label
                      htmlFor="source-station-select"
                      className="block text-xs font-semibold text-slate-700 mb-1"
                    >
                      {t.sourceStationLabel}
                    </label>
                    <select
                      id="source-station-select"
                      value={sourceStationId}
                      onChange={(e) => handleSourceChange(e.target.value)}
                      className="w-full h-10 px-3 rounded-lg border border-slate-200 bg-white text-sm font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
                    >
                      {stations.map((st) => (
                        <option key={st.id} value={st.id}>
                          {st.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex items-center gap-2">
                    <div className="h-px flex-1 bg-slate-200" />
                    <button
                      type="button"
                      onClick={handleSwapStations}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white border border-slate-200 hover:bg-stone-100 text-[11px] font-semibold text-slate-700 cursor-pointer"
                    >
                      <ArrowUpDown className="w-3 h-3 text-teal-700" />
                      <span>{t.swapStations}</span>
                    </button>
                    <div className="h-px flex-1 bg-slate-200" />
                  </div>

                  <div>
                    <label
                      htmlFor="dest-station-select"
                      className="block text-xs font-semibold text-slate-700 mb-1"
                    >
                      {t.destinationStationLabel}
                    </label>
                    <select
                      id="dest-station-select"
                      value={destStationId}
                      onChange={(e) => handleDestStationChange(e.target.value)}
                      className="w-full h-10 px-3 rounded-lg border border-slate-200 bg-white text-sm font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
                    >
                      {stations.map((st) => (
                        <option key={st.id} value={st.id}>
                          {st.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Time of Day */}
                <div>
                  <label
                    htmlFor="time-band-select"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    {t.timeBandLabel}
                  </label>
                  <select
                    id="time-band-select"
                    value={timeBand}
                    onChange={(e) => handleTimeBandChange(e.target.value)}
                    className="w-full h-11 px-3 rounded-xl border border-slate-200 bg-stone-50 text-sm font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white"
                  >
                    {timeBands.map((band) => (
                      <option key={band} value={band}>
                        {formatTimeBand(band, t)}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Keyword + AI Place Identifier */}
                <div className="space-y-2">
                  <label
                    htmlFor="destination-query"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    {t.queryLabel}
                  </label>
                  <div className="flex gap-2">
                    <div className="relative flex-1 min-w-0">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="destination-query"
                        type="text"
                        value={query}
                        onChange={(e) => {
                          setQuery(e.target.value);
                          if (selectedMapPlace) setSelectedMapPlace(null);
                        }}
                        placeholder={t.queryPlaceholder}
                        className="w-full h-11 pl-9 pr-3 rounded-xl border border-slate-200 bg-stone-50 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={handleIdentifyPlaces}
                      disabled={identifyingPlaces}
                      className="h-11 px-3.5 rounded-xl border border-orange-300 bg-orange-50 hover:bg-orange-100 text-orange-900 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0 disabled:opacity-60"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-orange-600 shrink-0" />
                      <span>{identifyingPlaces ? t.identifyingBtn : t.identifyBtn}</span>
                    </button>
                  </div>

                  {/* AI + Keyword Identified Suggestions -> Selecting pins on OpenStreetMap */}
                  {placeSuggestions.length > 0 && (
                    <div className="rounded-xl border border-teal-200 bg-teal-50/60 p-3 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-[11px] font-bold text-teal-900">
                          {t.suggestionsHeading}
                        </p>
                        {suggestionsSource && (
                          <span className="text-[10px] font-bold uppercase text-orange-700">
                            {suggestionsSource === "gemini"
                              ? t.sourceGemini
                              : t.sourceFallback}
                          </span>
                        )}
                      </div>
                      <div className="space-y-1.5">
                        {placeSuggestions.map((item, idx) => (
                          <button
                            key={`${item.label}-${idx}`}
                            type="button"
                            onClick={() => handleSelectSuggestion(item)}
                            className="w-full text-left bg-white hover:bg-orange-50 border border-slate-200 hover:border-orange-300 rounded-lg px-3 py-2 transition-colors cursor-pointer"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                                <MapPin className="w-3.5 h-3.5 text-orange-600 shrink-0" />
                                {item.label}
                              </span>
                              {item.matched_station && (
                                <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-teal-50 text-teal-800 border border-teal-200 shrink-0">
                                  {item.matched_station}
                                </span>
                              )}
                            </div>
                            {item.reason && (
                              <p className="text-[11px] text-slate-500 mt-0.5 pl-5">
                                {item.reason}
                              </p>
                            )}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {selectedMapPlace?.name && (
                    <p className="text-[11px] font-semibold text-teal-800 bg-teal-50 border border-teal-200 rounded-lg px-3 py-2 flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-orange-600 shrink-0" />
                      <span className="truncate">{t.pinReadyNote}</span>
                    </p>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={loadingRecommend}
                  className="w-full h-11 rounded-xl bg-teal-800 hover:bg-teal-900 disabled:opacity-60 text-white font-bold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <Zap className="w-4 h-4 text-orange-400 shrink-0" />
                  <span>{loadingRecommend ? t.searching : t.submit}</span>
                </button>
              </form>

              {/* Simulate Disruption Toggles */}
              <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-3">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-orange-700">
                  <ShieldAlert className="w-4 h-4 shrink-0" />
                  <span>{t.simulateDisruption}</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-stretch">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={autoUnavailable}
                    onClick={handleToggleAutoUnavailable}
                    className={`flex items-center justify-between gap-2 px-3.5 py-3 rounded-xl border text-left transition-colors cursor-pointer ${
                      autoUnavailable
                        ? "bg-orange-50 border-orange-400 text-orange-950"
                        : "bg-stone-50 border-slate-200 text-slate-700 hover:bg-stone-100"
                    }`}
                  >
                    <span className="text-xs font-semibold">{t.autoUnavailable}</span>
                    <span
                      className={`w-10 h-5.5 rounded-full p-0.5 transition-colors shrink-0 flex items-center ${
                        autoUnavailable
                          ? "bg-orange-500 justify-end"
                          : "bg-slate-300 justify-start"
                      }`}
                    >
                      <span className="w-4.5 h-4.5 rounded-full bg-white shadow-sm" />
                    </span>
                  </button>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={Boolean(closedExitId)}
                    onClick={handleToggleExitClosed}
                    className={`flex items-center justify-between gap-2 px-3.5 py-3 rounded-xl border text-left transition-colors cursor-pointer ${
                      closedExitId
                        ? "bg-orange-50 border-orange-400 text-orange-950"
                        : "bg-stone-50 border-slate-200 text-slate-700 hover:bg-stone-100"
                    }`}
                  >
                    <div className="min-w-0">
                      <span className="block text-xs font-semibold">
                        {t.exitClosed}
                        {closedExitId ? ` (${closedExitId})` : ""}
                      </span>
                      <span className="block text-[10px] text-slate-500 truncate">
                        {t.exitClosedHint}
                      </span>
                    </div>
                    <span
                      className={`w-10 h-5.5 rounded-full p-0.5 transition-colors shrink-0 flex items-center ${
                        closedExitId
                          ? "bg-orange-500 justify-end"
                          : "bg-slate-300 justify-start"
                      }`}
                    >
                      <span className="w-4.5 h-4.5 rounded-full bg-white shadow-sm" />
                    </span>
                  </button>
                </div>
              </section>
            </div>

            {/* Right Column: OpenStreetMap + Results */}
            <div className="lg:col-span-7 space-y-5 min-w-0">
              <MapPicker
                destinationStation={destinationStation}
                selectedPlace={selectedMapPlace}
                onSelectPlace={handleMapSelectPlace}
                t={t}
              />

              {recommendError && (
                <div
                  role="alert"
                  className="bg-rose-50 border border-rose-200 text-rose-900 rounded-2xl p-4 flex items-start gap-2.5 text-sm"
                >
                  <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
                  <span>{recommendError}</span>
                </div>
              )}

              {loadingRecommend ? (
                <ResultSkeleton />
              ) : result ? (
                <ResultCards result={result} t={t} />
              ) : (
                !recommendError && (
                  <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-6 text-center space-y-1.5">
                    <p className="text-sm font-bold text-slate-900">
                      {t.emptyStateTitle}
                    </p>
                    <p className="text-xs text-slate-500 leading-relaxed max-w-md mx-auto">
                      {t.emptyStateBody}
                    </p>
                  </div>
                )
              )}
            </div>
          </div>
        ) : activePage === "assistant" ? (
          /* ================= VOICE ASSISTANT PAGE ================= */
          <VoiceAssistant
            language={language}
            t={t}
            sourceStationId={sourceStationId}
            destinationStation={destinationStation}
            timeBand={timeBand}
            autoUnavailable={autoUnavailable}
            closedExitId={closedExitId}
            onOpenRouteInPlanner={handleOpenRouteFromAssistant}
          />
        ) : (
          /* ================= STATION GUIDE PAGE ================= */
          <StationGuide
            stations={stations}
            timeBands={timeBands}
            t={t}
            onPickStationLandmark={handlePickStationLandmark}
          />
        )}
      </main>

      {stationsData?.data_note && (
        <footer className="max-w-6xl w-full mx-auto px-4 sm:px-6 lg:px-8 pb-6 pt-2 text-center text-[11px] text-slate-400">
          {stationsData.line ? `${stationsData.line} · ` : ""}
          {stationsData.data_note}
        </footer>
      )}
    </div>
  );
}
