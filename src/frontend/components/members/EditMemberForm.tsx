"use client";

import { useActionState } from "react";
import { updateMemberProfile, type MemberFormState } from "@/backend/actions/member";

interface Props {
  member: { id: string; memberId: string; fullName: string; phoneNumber: string; emailAddress: string | null; address: string | null; notes: string | null };
  phoneLocked: boolean;
}

const input = "h-10 w-full rounded-md border border-border bg-background px-3 text-sm focus:outline-none focus:ring-1 focus:ring-brand-500";

export default function EditMemberForm({ member, phoneLocked }: Props) {
  const [state, action, pending] = useActionState<MemberFormState, FormData>(updateMemberProfile, {});
  return (
    <form action={action} className="space-y-4 rounded-xl border border-border bg-card p-6">
      <input type="hidden" name="id" value={member.id} />
      {state.error && <div role="alert" className="rounded-md border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-400">{state.error}</div>}
      <label className="block space-y-1 text-sm font-medium">Member ID
        <input value={member.memberId} disabled className={`${input} opacity-60`} />
      </label>
      <label className="block space-y-1 text-sm font-medium">Full name
        <input name="fullName" required minLength={2} maxLength={100} defaultValue={member.fullName} className={input} />
      </label>
      {phoneLocked ? (
        <p className="text-xs text-zinc-500">Phone number is hidden for your role and cannot be edited.</p>
      ) : (
        <label className="block space-y-1 text-sm font-medium">Phone number
          <input name="phoneNumber" required minLength={6} maxLength={20} defaultValue={member.phoneNumber} className={input} />
        </label>
      )}
      <label className="block space-y-1 text-sm font-medium">Email
        <input name="emailAddress" type="email" defaultValue={member.emailAddress ?? ""} className={input} />
      </label>
      <label className="block space-y-1 text-sm font-medium">Address
        <input name="address" maxLength={300} defaultValue={member.address ?? ""} className={input} />
      </label>
      <label className="block space-y-1 text-sm font-medium">Notes
        <textarea name="notes" maxLength={1000} rows={3} defaultValue={member.notes ?? ""} className={`${input} h-auto py-2`} />
      </label>
      <button type="submit" disabled={pending} className="h-10 rounded-md bg-brand-500 px-5 text-sm font-medium text-white hover:bg-brand-600 disabled:opacity-60">
        {pending ? "Saving..." : "Save changes"}
      </button>
    </form>
  );
}
