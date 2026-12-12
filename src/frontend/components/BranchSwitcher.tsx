"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Building2, Check, ChevronsUpDown, Loader2 } from "lucide-react";
import { switchBranch } from "@/backend/actions/branch";
import { cn } from "@/shared/utils";

export interface BranchOption {
  id: string;
  name: string;
  branchCode: string | null;
  city: string | null;
}

/**
 * Chain owner's branch context switcher. Switching re-renders every
 * dashboard view for the selected branch; the staff session is untouched.
 */
export default function BranchSwitcher({
  branches,
  activeGymId,
  organizationName,
}: {
  branches: BranchOption[];
  activeGymId: string;
  organizationName: string | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const active = branches.find((b) => b.id === activeGymId) ?? branches[0];

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const choose = (id: string) => {
    setOpen(false);
    if (id === activeGymId) return;
    setError(null);
    startTransition(async () => {
      const res = await switchBranch(id);
      if (!res.ok) setError(res.error ?? "Could not switch branch.");
      router.refresh();
    });
  };

  return (
    <div ref={ref} className="relative mx-3 mt-4">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="group flex w-full items-center gap-3 rounded-xl border border-slate-800 bg-slate-900/60 p-2.5 text-left transition-colors hover:border-cyan-500/40 hover:bg-slate-900"
      >
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-cyan-500 to-emerald-500 text-slate-950 shadow-[0_0_20px_-4px_rgb(6_182_212/0.6)]">
          {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Building2 className="h-4 w-4" aria-hidden="true" />}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[10.5px] font-semibold tracking-wider text-cyan-400/80 uppercase">{organizationName ?? "All branches"}</p>
          <p className="truncate text-sm font-semibold text-slate-100">{active?.name ?? "Select branch"}</p>
          {active?.branchCode && <p className="font-mono text-[10.5px] text-slate-500">{active.branchCode}</p>}
        </div>
        <ChevronsUpDown className="h-4 w-4 shrink-0 text-slate-500 group-hover:text-slate-300" aria-hidden="true" />
      </button>

      {open && (
        <ul
          role="listbox"
          aria-label="Switch branch"
          className="absolute inset-x-0 top-full z-50 mt-1.5 max-h-72 overflow-y-auto rounded-xl border border-slate-700 bg-slate-950/95 p-1 shadow-2xl backdrop-blur"
        >
          {branches.map((b) => (
            <li key={b.id}>
              <button
                type="button"
                role="option"
                aria-selected={b.id === activeGymId}
                onClick={() => choose(b.id)}
                className={cn(
                  "flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm",
                  b.id === activeGymId ? "bg-cyan-500/10 text-white" : "text-slate-300 hover:bg-slate-800",
                )}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{b.name}</span>
                  <span className="block truncate text-[11px] text-slate-500">
                    {[b.branchCode, b.city].filter(Boolean).join(" · ")}
                  </span>
                </span>
                {b.id === activeGymId && <Check className="h-4 w-4 text-cyan-400" aria-hidden="true" />}
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && <p className="mt-1 px-1 text-xs text-rose-400">{error}</p>}
    </div>
  );
}
