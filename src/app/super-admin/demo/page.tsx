import { requirePlatformAdminPage } from "@/backend/platform-auth";
import { latestDemoReset } from "@/backend/demo-sandbox";
import { formatIst } from "@/shared/ist-date";
import { DemoControls } from "./demo-controls";
import { Panel } from "../components";

export const dynamic = "force-dynamic";

export default async function DemoModePage() {
  const admin = await requirePlatformAdminPage();
  const { gym, lastResetAt, slugConflict } = await latestDemoReset();
  return <Panel name={admin.name} email={admin.email}>
    <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
      <div><p className="text-sm font-semibold tracking-wide text-[#FFC300]">SALES WALKTHROUGH</p><h1 className="mt-2 text-3xl font-bold sm:text-4xl">Demo Mode Control Center</h1><p className="mt-2 text-sm text-white/55">Operate the isolated Aimrix demo tenant without changing any paying gym.</p></div>
      <div className="rounded-xl border border-white/10 bg-[#2C3E50] px-4 py-3"><p className="text-xs text-white/50">Last reset · IST</p><p className="mt-1 text-sm font-semibold text-[#DAF7A6]">{lastResetAt ? formatIst(lastResetAt, "dd MMM yyyy · hh:mm a") : "Not reset yet"}</p></div>
    </div>
    <section className="mb-6 rounded-2xl border border-white/10 bg-[#2C3E50] p-5">
      <div className="flex flex-wrap items-start justify-between gap-4"><div><h2 className="text-lg font-semibold">{gym?.name ?? "Aimrix Demo Fitness Club"}</h2><p className="mt-1 text-sm text-white/50">Slug: aimrix-demo · Sandbox: {gym ? "Verified demo tenant" : slugConflict ? "Blocked: this slug belongs to a non-demo gym" : "Not provisioned"}</p></div>{gym && <div className="rounded-full border border-[#DAF7A6]/25 bg-[#DAF7A6]/10 px-3 py-1 text-xs font-bold text-[#DAF7A6]">{gym.planTier.replace("_", " ")} · {gym.subscriptionStatus}</div>}</div>
      {slugConflict && <p role="alert" className="mt-4 rounded-lg bg-[#C70039]/20 px-3 py-2 text-sm">The demo slug is already attached to a real gym. All demo controls are blocked until an administrator resolves the collision.</p>}
    </section>
    <DemoControls gymId={gym?.id ?? null} tier={gym?.planTier ?? null} disabled={slugConflict} />
    <p className="mt-7 text-xs leading-5 text-white/40">Resets never update or delete AuditLog or PlatformAuditLog rows. Members already referenced by immutable AuditLog entries are retained as archived, anonymized demo records so their foreign keys remain valid.</p>
  </Panel>;
}
