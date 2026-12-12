import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePlatformAdminPage } from "@/backend/platform-auth";
import { getPlatformGymDetail } from "@/backend/platform-governance";
import { effectiveMemberLimit, effectiveStaffLimit, FEATURE_LABELS, isFeatureFlag, PLAN_CATALOG } from "@/shared/plan-catalog";
import { Panel } from "../../components";
import { GymControls } from "./gym-controls";

const dates = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" });
const dateTime = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });
function quota(current: number, max: number | null) { return `${current.toLocaleString("en-IN")} / ${max === null ? "Unlimited" : max.toLocaleString("en-IN")}`; }

export default async function PlatformGymDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const admin = await requirePlatformAdminPage();
  const { id } = await params;
  const gym = await getPlatformGymDetail(id);
  if (!gym) notFound();
  const overrides = gym.featureOverridesJson && typeof gym.featureOverridesJson === "object" && !Array.isArray(gym.featureOverridesJson)
    ? Object.entries(gym.featureOverridesJson).filter(([key, value]) => isFeatureFlag(key) && typeof value === "boolean")
    : [];
  return <Panel name={admin.name} email={admin.email}>
    <div className="flex flex-wrap items-start justify-between gap-4"><div><p className="text-sm font-semibold tracking-wide text-[#DAF7A6]">GYM CONTROL</p><h1 className="mt-2 text-3xl font-bold sm:text-4xl">{gym.name}</h1><p className="mt-2 text-white/50">{gym.slug ?? gym.id}{gym.isDemo ? " · Demo gym" : ""}</p><p className="mt-1 text-sm text-white/60">Chain: {gym.organization ? <Link prefetch={false} href={`/super-admin/chains/${gym.organization.id}`} className="text-[#DAF7A6] hover:underline">{gym.organization.name}{gym.branchCode ? ` · ${gym.branchCode}` : ""}</Link> : <Link prefetch={false} href="/super-admin/chains" className="text-white/45 hover:underline">Not in a chain</Link>}</p></div><span className={`rounded-full px-3 py-1.5 text-sm font-semibold ${gym.liveState === "SUSPENDED" ? "bg-[#C70039]/20 text-[#ff8fa6]" : gym.liveState === "ACTIVE" ? "bg-[#DAF7A6]/10 text-[#DAF7A6]" : "bg-[#FFC300]/15 text-[#FFC300]"}`}>{gym.liveState}</span></div>
    <div className="mt-7 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <section className="rounded-2xl border border-white/10 bg-[#2C3E50] p-5"><p className="text-sm text-white/55">Paid tier</p><p className="mt-2 text-xl font-bold">{gym.planTier.replace("_", " ")}</p></section>
      <section className="rounded-2xl border border-white/10 bg-[#2C3E50] p-5"><p className="text-sm text-white/55">Stored status</p><p className="mt-2 text-xl font-bold">{gym.subscriptionStatus}</p></section>
      <section className="rounded-2xl border border-white/10 bg-[#2C3E50] p-5"><p className="text-sm text-white/55">Expiry (IST)</p><p className="mt-2 text-xl font-bold">{gym.subscriptionEndsAt ? dates.format(gym.subscriptionEndsAt) : "No expiry"}</p>{gym.graceEndsAt && <p className="mt-1 text-xs text-white/45">Grace ends {dateTime.format(gym.graceEndsAt)}</p>}</section>
      <section className="rounded-2xl border border-white/10 bg-[#2C3E50] p-5"><p className="text-sm text-white/55">Last renewed</p><p className="mt-2 text-xl font-bold">{gym.lastRenewedAt ? dateTime.format(gym.lastRenewedAt) : "Not recorded"}</p></section>
    </div>
    <div className="mt-4 grid gap-4 sm:grid-cols-2">
      <section className="rounded-2xl border border-white/10 bg-[#2C3E50] p-5"><p className="text-sm text-white/55">Active members / quota</p><p className="mt-2 text-2xl font-bold text-[#DAF7A6]">{quota(gym.activeMembers, effectiveMemberLimit(gym.planTier, gym.maxActiveMembers))}</p></section>
      <section className="rounded-2xl border border-white/10 bg-[#2C3E50] p-5"><p className="text-sm text-white/55">Active staff / quota</p><p className="mt-2 text-2xl font-bold text-[#DAF7A6]">{quota(gym.activeStaff, effectiveStaffLimit(gym.planTier, gym.maxStaffUsers))}</p></section>
    </div>
    <section className="mt-4 rounded-2xl border border-white/10 bg-[#2C3E50] p-5"><h2 className="font-semibold">Feature overrides</h2><div className="mt-3 flex flex-wrap gap-2">{overrides.length ? overrides.map(([key, value]) => <span key={key} className={`rounded-full px-3 py-1 text-xs ${value ? "bg-[#DAF7A6]/10 text-[#DAF7A6]" : "bg-white/10 text-white/65"}`}>{isFeatureFlag(key) ? FEATURE_LABELS[key] : key}: {value ? "on" : "off"}</span>) : <span className="text-sm text-white/45">No custom overrides.</span>}</div></section>
    <section className="mt-4 rounded-2xl border border-white/10 bg-[#2C3E50] p-5"><h2 className="font-semibold">Billing notes</h2><p className="mt-2 whitespace-pre-wrap break-words text-sm text-white/60">{gym.billingNotes || "No billing notes."}</p></section>
    <GymControls gymId={gym.id} currentTier={gym.planTier} status={gym.subscriptionStatus} memberLimit={effectiveMemberLimit(gym.planTier, gym.maxActiveMembers)} staffLimit={effectiveStaffLimit(gym.planTier, gym.maxStaffUsers)} activeMembers={gym.activeMembers} activeStaff={gym.activeStaff} plan={{ maxActiveMembers: PLAN_CATALOG[gym.planTier].maxActiveMembers, memberCeiling: PLAN_CATALOG[gym.planTier].memberCeiling, extraMemberPackSize: PLAN_CATALOG[gym.planTier].extraMemberPackSize, extraMemberPackInr: PLAN_CATALOG[gym.planTier].extraMemberPackInr }} />
  </Panel>;
}
