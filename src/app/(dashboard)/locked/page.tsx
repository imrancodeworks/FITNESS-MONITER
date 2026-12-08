import Link from "next/link";
import { connection } from "next/server";
import { Lock, Settings } from "lucide-react";
import { requirePageCapability } from "@/lib/auth-guard";
import { getCurrentGym } from "@/lib/gym";
import { getEntitledFeatureMap } from "@/lib/entitlements";
import { isFeatureFlag, PLAN_CATALOG, PLAN_LABELS, requiredPlanFor } from "@/lib/plan-catalog";
import { can } from "@/lib/permissions";

export const metadata = { title: "Locked feature" };

const labelFor = (key: string) => key.replaceAll("_", " ").replace(/\b\w/g, (c) => c.toUpperCase());

/**
 * Shown instead of a locked module. Two different reasons are never confused:
 *  - plan: the paid plan does not include the module (cannot be switched on by the gym)
 *  - off:  the plan includes it but the manager has not turned it on in Settings
 */
export default async function LockedFeaturePage({ searchParams }: { searchParams: Promise<{ feature?: string }> }) {
  await connection();
  const ctx = await requirePageCapability();
  const gym = await getCurrentGym();
  const { feature } = await searchParams;
  const key = typeof feature === "string" && isFeatureFlag(feature) ? feature : null;
  const entitled = key ? (await getEntitledFeatureMap(gym.id))[key] : false;
  const plan = key ? requiredPlanFor(key) : "GROWTH_PRO";
  const def = PLAN_CATALOG[plan];
  return (
    <div className="mx-auto max-w-xl space-y-5 py-10 text-center">
      <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl border border-border bg-card"><Lock className="h-7 w-7 text-zinc-400" aria-hidden="true" /></div>
      <h1 className="text-2xl font-bold tracking-tight">{key ? labelFor(key) : "This feature"} is locked</h1>
      {entitled ? (
        <>
          <p className="text-sm text-zinc-400">Your plan includes this module, but it is switched off for your gym.</p>
          {can(ctx, "settings.manage") ? (
            <Link prefetch={false} href="/settings" className="inline-flex h-10 items-center gap-2 rounded-md bg-brand-500 px-4 text-sm font-medium text-white"><Settings className="h-4 w-4" aria-hidden="true" /> Turn it on in Settings</Link>
          ) : <p className="text-sm text-zinc-500">Ask your branch manager to turn it on.</p>}
        </>
      ) : (
        <>
          <p className="text-sm text-zinc-400">This module is included in the <strong className="text-zinc-200">{PLAN_LABELS[plan]}</strong> plan (Rs {def.monthlyInr.toLocaleString("en-IN")}/month). Your current plan, <strong className="text-zinc-200">{PLAN_LABELS[gym.planTier]}</strong>, does not include it, so it cannot be opened or used.</p>
          <p className="text-sm text-zinc-500">To upgrade, contact Aimrix Software Solutions - your administrator can change the plan instantly.</p>
        </>
      )}
    </div>
  );
}
