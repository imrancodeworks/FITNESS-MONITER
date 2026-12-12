export const dynamic = "force-dynamic";

import { requirePageCapability } from "@/backend/auth-guard";
import { getCurrentGym } from "@/backend/gym";
import BackButton from "@/frontend/components/BackButton";
import LiveRefresh from "@/frontend/components/LiveRefresh";
import { DemoSandboxRibbon } from "@/frontend/components/demo/DemoSandboxRibbon";

/** Mobile-first shell for the trainer portal (no desk sidebar). */
export default async function TrainerLayout({ children }: { children: React.ReactNode }) {
  await requirePageCapability();
  const gym = await getCurrentGym();
  return (
    <div className="min-h-dvh w-full">
    {gym.isDemo && <DemoSandboxRibbon tier={gym.planTier} />}
    <div
      className="min-h-dvh w-full px-4 py-6"
      style={{ backgroundImage: "radial-gradient(700px 400px at 50% -10%, rgb(6 182 212 / 0.14), transparent 70%)" }}
    >
      <main className="mx-auto w-full max-w-2xl"><LiveRefresh /><BackButton hideOn="/trainer-portal" fallback="/trainer-portal" className="border-slate-700 text-slate-300 hover:bg-slate-800" />{children}</main>
    </div>
    </div>
  );
}
