"use client";
import { ConfirmSubmit } from "@/frontend/components/ui/Confirm";


import { useActionState } from "react";
import { Ban } from "lucide-react";
import { voidPayment, type VoidPaymentState } from "@/backend/actions/payment";

/** Manager-only: cancel a payment with a reason (kept on record, audited). */
export default function VoidPaymentForm({ paymentId }: { paymentId: string }) {
  const [state, formAction, isPending] = useActionState<VoidPaymentState, FormData>(voidPayment, {});
  if (state.ok) {
    return <p className="text-sm text-amber-300">Payment cancelled. Balances and reports have been updated.</p>;
  }
  return (
    <details className="rounded-lg border border-rose-500/30 bg-rose-500/5 p-4 text-sm">
      <summary className="cursor-pointer font-medium text-rose-300">Cancel this payment…</summary>
      <form action={formAction} className="mt-3 space-y-3">
        <input type="hidden" name="paymentId" value={paymentId} />
        <label htmlFor="void-reason" className="block text-slate-300">
          Reason (recorded in the audit log)
        </label>
        <input
          id="void-reason"
          name="reason"
          required
          minLength={5}
          maxLength={300}
          placeholder="e.g. Entered against the wrong member"
          className="w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
        />
        {state.error && (
          <p role="alert" className="text-rose-300">
            {state.error}
          </p>
        )}
        <ConfirmSubmit title="Cancel this payment?" message="This reverses the payment. Balances and reports update immediately and the action is audited." okLabel="Yes, cancel payment" cancelLabel="Keep payment" danger disabled={isPending} className="inline-flex h-9 items-center gap-2 rounded-md bg-rose-600 px-4 font-medium text-white hover:bg-rose-500 disabled:opacity-60" summarize={(fd) => [["Reason", String(fd.get("reason") ?? "")]]}>
          <Ban className="h-4 w-4" aria-hidden="true" /> {isPending ? "Cancelling…" : "Cancel payment"}
        </ConfirmSubmit>
      </form>
    </details>
  );
}
