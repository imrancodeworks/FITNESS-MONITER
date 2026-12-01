import type { PlanTier } from "@prisma/client";

export function DemoSandboxRibbon({ tier }: { tier: PlanTier }) {
  const label = tier === "GROWTH_PRO" ? "GROWTH PRO" : tier;
  return <div className="demo-sandbox-ribbon flex flex-wrap items-center justify-between gap-2 border-b-2 border-[#FFC300] px-4 py-2 text-sm font-bold sm:px-6">
    <span>DEMO SANDBOX · Tier: {label}</span>
    <form action="/super-admin/api/demo/exit" method="post">
      <button type="submit" className="rounded-md border border-[#18232E]/30 px-3 py-1 text-xs font-bold hover:bg-[#18232E]/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#18232E]">Exit Demo</button>
    </form>
  </div>;
}
