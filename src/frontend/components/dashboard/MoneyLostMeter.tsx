import Link from "next/link";
import { AlertCircle, ArrowRight, Clock, ShieldAlert, Users } from "lucide-react";
import type { MoneyLostSummary } from "@/backend/retention";

export default function MoneyLostMeter({ data }: { data: MoneyLostSummary }) {
  return (
    <div className="rounded-xl border border-rose-500/30 bg-gradient-to-br from-rose-950/20 via-card to-card p-6 shadow-sm">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between border-b border-border/60 pb-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-rose-500/10 text-rose-400">
            <ShieldAlert className="h-5 w-5 animate-pulse" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-base font-semibold tracking-tight text-foreground flex items-center gap-2">
              Live Revenue-At-Risk Meter
              <span className="inline-flex items-center rounded-full bg-rose-500/10 px-2 py-0.5 text-xs font-medium text-rose-400 border border-rose-500/20">
                Action Needed
              </span>
            </h2>
            <p className="text-xs text-muted-foreground">
              Immediate revenue leakage across unpaid balances, upcoming expiries, and absent members.
            </p>
          </div>
        </div>

        <div className="flex items-baseline gap-2">
          <span className="text-xs uppercase tracking-wider text-muted-foreground font-medium">Total At Risk:</span>
          <span className="text-2xl sm:text-3xl font-extrabold text-rose-400 tabular-nums">
            ₹{data.totalAtRisk.toLocaleString("en-IN")}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-4">
        {/* Overdue Unpaid Balances */}
        <Link prefetch={false}
          href="/partially-paid"
          className="group rounded-lg border border-border/60 bg-background/50 p-3 transition-colors hover:border-rose-500/50 hover:bg-muted/50"
        >
          <div className="flex items-center justify-between text-xs text-muted-foreground mb-1">
            <span className="flex items-center gap-1.5 font-medium">
              <AlertCircle className="h-3.5 w-3.5 text-rose-400" /> Overdue Unpaid
            </span>
            <span className="text-[11px] rounded bg-muted px-1.5 py-0.5">{data.unpaidCount} members</span>
          </div>
          <p className="text-lg font-bold text-foreground tabular-nums">
            ₹{data.unpaidTotal.toLocaleString("en-IN")}
          </p>
          <p className="mt-1 text-[11px] text-muted-foreground flex items-center gap-1 group-hover:text-rose-400">
            Collect dues <ArrowRight className="h-3 w-3" />
          </p>
        </Link>

        {/* Expiring in 7 Days */}
        <Link prefetch={false}
          href="/expiring-soon"
          className="group rounded-lg border border-border/60 bg-background/50 p-3 transition-colors hover:border-amber-500/50 hover:bg-muted/50"
        >
          <div className="flex items-center justify-between text-xs text-muted-foreground mb-1">
            <span className="flex items-center gap-1.5 font-medium">
              <Clock className="h-3.5 w-3.5 text-amber-400" /> Expiring in 7 Days
            </span>
            <span className="text-[11px] rounded bg-muted px-1.5 py-0.5">{data.expiringSoonCount} plans</span>
          </div>
          <p className="text-lg font-bold text-foreground tabular-nums">
            ₹{data.expiringSoonTotal.toLocaleString("en-IN")}
          </p>
          <p className="mt-1 text-[11px] text-muted-foreground flex items-center gap-1 group-hover:text-amber-400">
            Send renewals <ArrowRight className="h-3 w-3" />
          </p>
        </Link>

        {/* 3+ Days Absent Active Members */}
        <Link prefetch={false}
          href="/retention?tab=absent"
          className="group rounded-lg border border-border/60 bg-background/50 p-3 transition-colors hover:border-cyan-500/50 hover:bg-muted/50"
        >
          <div className="flex items-center justify-between text-xs text-muted-foreground mb-1">
            <span className="flex items-center gap-1.5 font-medium">
              <Users className="h-3.5 w-3.5 text-cyan-400" /> Absent 3+ Days
            </span>
            <span className="text-[11px] rounded bg-muted px-1.5 py-0.5">{data.absentCount} active</span>
          </div>
          <p className="text-lg font-bold text-foreground tabular-nums">
            ₹{data.absentTotal.toLocaleString("en-IN")}
          </p>
          <p className="mt-1 text-[11px] text-muted-foreground flex items-center gap-1 group-hover:text-cyan-400">
            Absence Radar <ArrowRight className="h-3 w-3" />
          </p>
        </Link>
      </div>
    </div>
  );
}
