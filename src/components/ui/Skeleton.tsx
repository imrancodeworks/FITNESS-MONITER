/** Placeholder blocks shown while a server page streams in (route `loading.tsx`). */
export function SkeletonBlock({ className = "" }: { className?: string }) {
  return <div aria-hidden="true" className={`animate-pulse rounded-lg bg-slate-700/40 ${className}`} />;
}

export function PageSkeleton({ cards = 4, rows = 6, label = "Loading" }: { cards?: number; rows?: number; label?: string }) {
  return (
    <div role="status" aria-live="polite" aria-busy="true" className="space-y-6">
      <span className="sr-only">{label}…</span>
      <div className="space-y-2">
        <SkeletonBlock className="h-8 w-56" />
        <SkeletonBlock className="h-4 w-80 max-w-full" />
      </div>
      {cards > 0 && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: cards }, (_, i) => <SkeletonBlock key={i} className="h-24" />)}
        </div>
      )}
      <div className="space-y-2 rounded-xl border border-slate-800 p-4">
        <SkeletonBlock className="h-9 w-64 max-w-full" />
        {Array.from({ length: rows }, (_, i) => <SkeletonBlock key={i} className="h-11" />)}
      </div>
    </div>
  );
}
