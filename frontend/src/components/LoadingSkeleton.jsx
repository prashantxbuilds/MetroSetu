export function InputSkeleton() {
  return (
    <div className="bg-white rounded-2xl border border-teal-100 shadow-sm p-4 space-y-4 animate-pulse">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="space-y-2">
          <div className="h-3.5 w-24 bg-slate-200 rounded" />
          <div className="h-11 bg-slate-100 rounded-xl" />
        </div>
        <div className="space-y-2">
          <div className="h-3.5 w-24 bg-slate-200 rounded" />
          <div className="h-11 bg-slate-100 rounded-xl" />
        </div>
      </div>
      <div className="space-y-2">
        <div className="h-3.5 w-36 bg-slate-200 rounded" />
        <div className="h-11 bg-slate-100 rounded-xl" />
      </div>
      <div className="flex flex-wrap gap-2">
        <div className="h-8 w-28 bg-slate-100 rounded-full" />
        <div className="h-8 w-24 bg-slate-100 rounded-full" />
        <div className="h-8 w-32 bg-slate-100 rounded-full" />
      </div>
      <div className="h-11 bg-teal-100 rounded-xl" />
    </div>
  );
}

export function ResultSkeleton() {
  return (
    <div className="space-y-4 animate-pulse" aria-busy="true" aria-label="Loading">
      <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="h-5 w-40 bg-slate-200 rounded" />
          <div className="h-6 w-24 bg-slate-200 rounded-full" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="h-16 bg-slate-100 rounded-xl" />
          <div className="h-16 bg-slate-100 rounded-xl" />
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
        <div className="h-5 w-36 bg-slate-200 rounded" />
        <div className="h-16 bg-teal-50 rounded-xl" />
        <div className="h-14 bg-slate-100 rounded-xl" />
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
        <div className="flex justify-between">
          <div className="h-5 w-32 bg-slate-200 rounded" />
          <div className="h-6 w-16 bg-slate-200 rounded" />
        </div>
        <div className="h-4 w-full bg-slate-200 rounded-full" />
        <div className="grid grid-cols-2 gap-2">
          <div className="h-4 bg-slate-100 rounded" />
          <div className="h-4 bg-slate-100 rounded" />
        </div>
      </div>
    </div>
  );
}
