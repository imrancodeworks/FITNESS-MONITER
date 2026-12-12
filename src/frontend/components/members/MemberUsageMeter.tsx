import Link from "next/link";
import { getMemberUsage } from "@/backend/entitlements";
import { PLAN_CATALOG, PLAN_LABELS } from "@/shared/plan-catalog";

/** Live "members used / plan limit" meter. Turns amber at 90% and red at the limit. */
export default async function MemberUsageMeter({ gymId, showUpgradeHint = false }: { gymId: string; showUpgradeHint?: boolean }) {
  const usage = await getMemberUsage(gymId);
  if (!usage) return null;
  const pct = Math.min(100, Math.round((usage.used / usage.limit) * 100));
  const full = usage.used >= usage.limit;
  const near = !full && pct >= 90;
  const colour = full ? "bg-rose-500" : near ? "bg-amber-400" : "bg-emerald-400";
  const plan = PLAN_CATALOG[usage.planTier];
  return (
    <div className="min-w-48 text-xs" aria-label="Member limit usage">
      <div className="flex items-center justify-between gap-3 text-zinc-400"><span>{PLAN_LABELS[usage.planTier]} plan</span><span className="font-medium text-zinc-200">{usage.used} / {usage.limit} members</span></div>
      <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-zinc-800"><div className={`h-full ${colour}`} style={{ width: `${pct}%` }} /></div>
      {(full || near) && showUpgradeHint && (
        <p className={`mt-1 ${full ? "text-rose-400" : "text-amber-400"}`}>
          {full ? "Member limit reached - new members are blocked. " : "Almost at your member limit. "}
          Ask Aimrix for a +{plan.extraMemberPackSize}-member pack (Rs {plan.extraMemberPackInr}/mo) or upgrade your plan.
        </p>
      )}
      {!showUpgradeHint && <Link prefetch={false} href="/members/new" className="sr-only">Add member</Link>}
    </div>
  );
}
