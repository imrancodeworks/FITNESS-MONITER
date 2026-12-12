"use client";

import { useActionState } from "react";
import { cancelMembershipPlan, type VoidPaymentState } from "@/backend/actions/payment";
import { ConfirmSubmit } from "@/frontend/components/ui/Confirm";

/** Manager-only: remove a plan booked by mistake. Refused while money is recorded against it. */
export default function CancelMembershipForm({ membershipId }: { membershipId: string }) {
  const [state, formAction, isPending] = useActionState<VoidPaymentState, FormData>(cancelMembershipPlan, {});
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-rose-300">Cancel plan…</summary>
      <form action={formAction} className="mt-2 w-60 space-y-2 whitespace-normal text-left">
        <input type="hidden" name="membershipId" value={membershipId} />
        <label className="block text-slate-300">
          Reason
          <input name="reason" required minLength={5} maxLength={300} className="mt-1 w-full rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-slate-100" />
        </label>
        {state.error && <p role="alert" className="text-rose-300">{state.error}</p>}
        <ConfirmSubmit title="Cancel this plan?" message="The plan and its dues are removed. The audit log keeps the record." okLabel="Yes, cancel plan" cancelLabel="Keep plan" danger disabled={isPending} className="inline-flex h-8 items-center rounded-md bg-rose-600 px-3 font-medium text-white disabled:opacity-60">
          {isPending ? "Cancelling…" : "Cancel plan"}
        </ConfirmSubmit>
      </form>
    </details>
  );
}
