"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Loader2 } from "lucide-react";
import { switchBranch } from "@/backend/actions/branch";

/** Switches the active branch, then opens that branch's dashboard. */
export default function OpenBranchButton({ gymId, current }: { gymId: string; current: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          const res = await switchBranch(gymId);
          if (res.ok) router.push("/");
        })
      }
      className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-700 px-3 text-xs font-medium text-slate-200 hover:border-cyan-500/50 hover:text-cyan-300 disabled:opacity-50"
    >
      {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />}
      {current ? "Open (current)" : "Open branch"}
    </button>
  );
}
