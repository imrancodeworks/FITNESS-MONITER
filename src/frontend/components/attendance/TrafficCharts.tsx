import { hourLabel } from "@/shared/time";

/**
 * Server-rendered attendance charts (no client JS): CSS hover tooltips,
 * a <details> table view for accessibility, single-hue sequential color.
 */

// Sequential cyan ramp for a dark surface: dim → bright (monotonic lightness).
const HEAT_STEPS = ["#132235", "#164e63", "#0e7490", "#0891b2", "#06b6d4", "#67e8f9"] as const;
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

function heatColor(value: number, max: number): string {
  if (value <= 0 || max <= 0) return HEAT_STEPS[0];
  const idx = 1 + Math.min(HEAT_STEPS.length - 2, Math.floor((value / max) * (HEAT_STEPS.length - 1)));
  return HEAT_STEPS[idx]!;
}

function fmtAvg(n: number): string {
  return n >= 10 ? n.toFixed(0) : n >= 1 ? n.toFixed(1) : n.toFixed(2).replace(/0$/, "");
}

/** 24-hour distribution of check-ins, as average check-ins per day. */
export function HourlyTrafficChart({ hourly, days }: { hourly: number[]; days: number }) {
  const avg = hourly.map((n) => n / Math.max(days, 1));
  const max = Math.max(...avg, 0);
  const peaks = new Set(
    avg
      .map((v, h) => ({ v, h }))
      .filter((x) => x.v > 0)
      .sort((a, b) => b.v - a.v)
      .slice(0, 3)
      .map((x) => x.h),
  );
  // Round the axis up to a "nice" value at the data's own magnitude (0.3 → 0.3, 23 → 30).
  const magnitude = max > 0 ? 10 ** Math.floor(Math.log10(max)) : 1;
  const niceMax = max <= 0 ? 1 : Math.ceil(max / magnitude) * magnitude;
  const gridLines = [0.5, 1].map((f) => niceMax * f);

  return (
    <figure className="space-y-3">
      <div className="relative h-56 pl-8">
        {/* Recessive gridlines + y labels */}
        {gridLines.map((g) => (
          <div key={g} className="absolute right-0 left-8 border-t border-dashed border-slate-800" style={{ bottom: `${(g / niceMax) * 100}%` }}>
            <span className="absolute -top-2 -left-8 w-7 text-right text-[10px] text-slate-500 tabular">{fmtAvg(g)}</span>
          </div>
        ))}
        <div className="absolute inset-x-8 bottom-0 border-t border-slate-700" style={{ left: "2rem", right: 0 }} />

        <div className="relative flex h-full items-end gap-[2px]">
          {avg.map((v, h) => {
            const pct = niceMax > 0 ? (v / niceMax) * 100 : 0;
            const isPeak = peaks.has(h);
            return (
              <div key={h} className="group relative flex h-full flex-1 items-end justify-center">
                {/* Hit target spans the full column height */}
                <div
                  className={isPeak ? "w-full rounded-t-[4px] bg-cyan-300" : "w-full rounded-t-[4px] bg-cyan-600 group-hover:bg-cyan-500"}
                  style={{ height: `${Math.max(pct, v > 0 ? 1.5 : 0)}%` }}
                />
                {isPeak && (
                  <span className="pointer-events-none absolute text-[10px] font-semibold text-slate-200 tabular" style={{ bottom: `calc(${pct}% + 4px)` }}>
                    {fmtAvg(v)}
                  </span>
                )}
                <div
                  role="tooltip"
                  className="pointer-events-none absolute bottom-full z-10 mb-1 hidden w-max rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs shadow-xl group-hover:block"
                >
                  <p className="font-semibold text-slate-100">
                    {hourLabel(h)} – {hourLabel((h + 1) % 24)}
                  </p>
                  <p className="text-slate-400 tabular">
                    {fmtAvg(v)} avg / day · {hourly[h]} total
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <div className="flex gap-[2px] pl-8 text-[10px] text-slate-500">
        {avg.map((_, h) => (
          <span key={h} className="flex-1 text-center">
            {h % 3 === 0 ? hourLabel(h).replace(" ", "") : ""}
          </span>
        ))}
      </div>
      <figcaption className="text-xs text-slate-500">
        Average check-ins per day by hour of entry (IST). Highlighted bars are the three busiest hours.
      </figcaption>
      <details className="text-xs text-slate-400">
        <summary className="cursor-pointer text-slate-500 hover:text-slate-300">View as table</summary>
        <table className="mt-2 w-full max-w-sm text-left">
          <thead className="text-slate-500">
            <tr>
              <th className="py-1 font-medium">Hour</th>
              <th className="py-1 text-right font-medium">Avg / day</th>
              <th className="py-1 text-right font-medium">Total</th>
            </tr>
          </thead>
          <tbody>
            {hourly.map((n, h) => (
              <tr key={h} className="border-t border-slate-800">
                <td className="py-1">{hourLabel(h)}</td>
                <td className="py-1 text-right">{fmtAvg(avg[h]!)}</td>
                <td className="py-1 text-right">{n}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}

/** Day-of-week × hour density grid. `grid[d][h]`, d = 0 (Mon) … 6 (Sun). */
export function WeeklyHeatmap({ grid }: { grid: number[][] }) {
  const max = Math.max(...grid.flat(), 0);
  return (
    <figure className="space-y-3">
      <div className="overflow-x-auto">
        <div className="min-w-[640px]">
          <div className="grid grid-cols-[2.5rem_repeat(24,minmax(0,1fr))] gap-[2px]">
            <span />
            {Array.from({ length: 24 }, (_, h) => (
              <span key={h} className="text-center text-[9px] text-slate-500">
                {h % 3 === 0 ? hourLabel(h).replace(" ", "") : ""}
              </span>
            ))}
            {grid.map((row, d) => (
              <div key={d} className="contents">
                <span className="pr-1 text-right text-[11px] leading-6 text-slate-400">{DAYS[d]}</span>
                {row.map((v, h) => (
                  <div key={h} className="group relative h-6 rounded-[3px]" style={{ backgroundColor: heatColor(v, max) }}>
                    <div
                      role="tooltip"
                      className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden w-max -translate-x-1/2 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs shadow-xl group-hover:block"
                    >
                      <p className="font-semibold text-slate-100">
                        {DAYS[d]} · {hourLabel(h)}
                      </p>
                      <p className="text-slate-400 tabular">{v} check-ins</p>
                    </div>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>
      <figcaption className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
        <span>Total check-ins by weekday and hour (IST).</span>
        <span className="flex items-center gap-1.5" aria-label="Color scale from fewer to more check-ins">
          Fewer
          {HEAT_STEPS.map((c) => (
            <span key={c} className="h-3 w-4 rounded-[2px]" style={{ backgroundColor: c }} />
          ))}
          More{max > 0 && <span className="tabular"> (max {max})</span>}
        </span>
      </figcaption>
    </figure>
  );
}
