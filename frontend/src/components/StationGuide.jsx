import { DoorOpen, MapPin, TrainFront, Users } from "lucide-react";
import { formatTimeBand } from "../i18n";

const CROWD_DOT = {
  low: "bg-emerald-500",
  medium: "bg-amber-500",
  high: "bg-rose-500",
};

export function StationGuide({ stations, timeBands, t, onPickStationLandmark }) {
  return (
    <div className="space-y-4">
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-5">
        <h2 className="text-base sm:text-lg font-bold text-slate-900">{t.guideTitle}</h2>
        <p className="text-xs sm:text-sm text-slate-500 mt-0.5">{t.guideSubtitle}</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 items-stretch">
        {stations.map((st) => (
          <article
            key={st.id}
            className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-4 flex flex-col h-full"
          >
            <div className="flex items-center gap-2.5 pb-2 border-b border-slate-100">
              <div className="w-8 h-8 rounded-lg bg-teal-800 text-orange-400 flex items-center justify-center shrink-0">
                <TrainFront className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h3 className="text-base font-extrabold text-slate-900 truncate">
                  {st.name}
                </h3>
                <p className="text-[11px] font-medium text-slate-500 uppercase">
                  {st.id}
                </p>
              </div>
            </div>

            {/* Platforms */}
            <div className="space-y-1.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                {t.guidePlatforms}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {(st.platforms || []).map((p) => (
                  <span
                    key={p.id}
                    className="px-2.5 py-1 rounded-lg bg-stone-50 border border-slate-200 text-xs font-semibold text-slate-800"
                  >
                    {p.id.toUpperCase()} → {p.towards}
                  </span>
                ))}
              </div>
            </div>

            {/* Exits & Accessibility */}
            <div className="space-y-1.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1">
                <DoorOpen className="w-3.5 h-3.5 text-teal-700" />
                <span>{t.guideExits}</span>
              </p>
              <ul className="space-y-1.5 text-xs">
                {(st.exits || []).map((ex) => (
                  <li
                    key={ex.id}
                    className="flex items-center justify-between gap-2 bg-stone-50 rounded-lg px-2.5 py-1.5 border border-slate-100"
                  >
                    <span className="font-medium text-slate-800 truncate">{ex.name}</span>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded shrink-0 ${
                        ex.has_lift
                          ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                          : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      {ex.has_lift ? t.liftAvailable : t.noLift}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            {/* Mapped Landmarks */}
            <div className="space-y-1.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1">
                <MapPin className="w-3.5 h-3.5 text-orange-600" />
                <span>{t.guideDestinations}</span>
              </p>
              <div className="flex flex-wrap gap-1.5">
                {(st.destinations || []).map((dest) => (
                  <button
                    key={dest.id}
                    type="button"
                    onClick={() => onPickStationLandmark(st, dest)}
                    className="px-2.5 py-1 rounded-lg bg-teal-50 hover:bg-teal-100 border border-teal-200 text-xs font-semibold text-teal-900 cursor-pointer text-left"
                  >
                    {dest.name}
                  </button>
                ))}
              </div>
            </div>

            {/* Crowd Matrix */}
            {st.crowd && (
              <div className="space-y-1.5 pt-1 mt-auto border-t border-slate-100">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1">
                  <Users className="w-3.5 h-3.5 text-slate-600" />
                  <span>{t.guideCrowd}</span>
                </p>
                <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                  {timeBands.map((band) => {
                    const firstExit = st.exits?.[0]?.id;
                    const lvl = (firstExit && st.crowd?.[firstExit]?.[band]) || "low";
                    return (
                      <div
                        key={band}
                        className="flex items-center justify-between gap-1 bg-stone-50 px-2 py-1 rounded border border-slate-100"
                      >
                        <span className="text-slate-600 truncate">
                          {formatTimeBand(band, t)}
                        </span>
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            CROWD_DOT[lvl] || CROWD_DOT.low
                          }`}
                          title={t.crowdLevels?.[lvl] || lvl}
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </article>
        ))}
      </div>
    </div>
  );
}
