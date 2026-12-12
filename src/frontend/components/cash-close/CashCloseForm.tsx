"use client";
import { ConfirmSubmit } from "@/frontend/components/ui/Confirm";


import { useActionState } from "react";
import { useClientValue } from "@/frontend/hooks/use-client-value";
import { newIdempotencyKey } from "@/shared/idempotency";
import { submitCashCloseAction, type CashCloseState } from "@/backend/actions/cash-close";
import { SubmitButton } from "@/frontend/components/SubmitButton";
import { CheckCircle2, AlertCircle, Banknote, ShieldCheck } from "lucide-react";

export default function CashCloseForm({
  isManager,
}: {
  isManager: boolean;
}) {
  const [state, formAction] = useActionState<CashCloseState, FormData>(
    submitCashCloseAction,
    {}
  );
  // Fresh idempotency key per mounted form (browser only, so no hydration mismatch).
  const idempotencyKey = useClientValue(() => `cc-${newIdempotencyKey()}`, "");

  return (
    <div className="rounded-xl border border-border bg-card p-6 shadow-sm">
      <div className="flex items-center gap-2.5 pb-4 border-b border-border/60">
        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-500/10 text-brand-500">
          <Banknote className="h-5 w-5" />
        </div>
        <div>
          <h2 className="text-lg font-semibold text-foreground">Record Shift Cash Close</h2>
          <p className="text-xs text-muted-foreground">
            Blind drawer verification: enter physical counted currency notes and coins.
          </p>
        </div>
      </div>

      {state.success ? (
        <div className="mt-6 rounded-lg border border-emerald-500/20 bg-emerald-950/20 p-5 text-emerald-400">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-5 w-5 shrink-0" />
            <h3 className="text-sm font-semibold">Shift Close Recorded Successfully</h3>
          </div>
          <p className="mt-1 text-xs text-slate-300">
            Your drawer count has been sealed and logged to the immutable audit trail.
            {state.duplicate && " (Duplicate submit ignored safely)."}
          </p>
          <button
            type="button"
            onClick={() => {
              // Reloading mounts a fresh form with a new idempotency key.
              window.location.reload();
            }}
            className="mt-4 rounded-md border border-emerald-500/30 bg-emerald-900/30 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-900/50"
          >
            Start New Shift Close
          </button>
        </div>
      ) : (
        <form action={formAction} className="mt-6 space-y-4">
          <input type="hidden" name="idempotencyKey" value={idempotencyKey} />

          {state.error && (
            <div className="flex items-center gap-2 rounded-md border border-rose-500/20 bg-rose-500/10 p-3 text-xs text-rose-400">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{state.error}</span>
            </div>
          )}

          <div>
            <label htmlFor="countedCash" className="block text-xs font-medium text-slate-300 mb-1">
              Counted Cash in Drawer (₹) *
            </label>
            <div className="relative">
              <span className="absolute left-3 top-2.5 text-sm font-semibold text-muted-foreground">
                ₹
              </span>
              <input
                id="countedCash"
                name="countedCash"
                type="number"
                step="0.01"
                min="0"
                required
                placeholder="0.00"
                className="w-full rounded-md border border-input bg-background pl-8 pr-3 py-2 text-base font-semibold tabular-nums text-foreground focus:border-brand-500 focus:outline-none"
              />
            </div>
            <p className="mt-1 text-[11px] text-muted-foreground">
              Total physical currency in drawer. Do not include UPI or card receipts.
            </p>
          </div>

          <div>
            <label htmlFor="notes" className="block text-xs font-medium text-slate-300 mb-1">
              Shift Notes / Remarks (Optional)
            </label>
            <textarea
              id="notes"
              name="notes"
              rows={2}
              maxLength={500}
              placeholder="e.g. ₹50 kept in drawer as small change for next shift."
              className="w-full rounded-md border border-input bg-background p-3 text-xs text-foreground placeholder:text-muted-foreground focus:border-brand-500 focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-between pt-2">
            <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <ShieldCheck className="h-3.5 w-3.5 text-brand-400" />
              <span>Shift record is cryptographically timestamped and immutable</span>
            </div>
            <div className="w-40">
              <ConfirmSubmit title="Submit shift close?" message="Your counted cash is final once submitted. You will not see the expected amount." editLabel="Edit count" okLabel="Yes, submit" className="flex h-10 w-full items-center justify-center rounded-md bg-brand-500 text-sm font-medium text-white hover:bg-brand-600" summarize={(fd) => [["Counted cash", `Rs ${fd.get("countedCash") || 0}`]]}>Submit Shift Close</ConfirmSubmit>
            </div>
          </div>
        </form>
      )}
    </div>
  );
}
