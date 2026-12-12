"use client";

import { useActionState } from "react";
import { Loader2, Save } from "lucide-react";
import { updateMemberAccess, type FormState } from "@/backend/actions/devices";

const input =
  "h-10 w-full rounded-lg border border-slate-700 bg-slate-950/60 px-3 font-mono text-sm text-slate-100 focus:ring-2 focus:ring-cyan-500/40 focus:outline-none";

export default function MemberAccessForm({
  memberId,
  biometricId,
  accessCardNo,
  suspended,
  roaming,
  chainName,
}: {
  memberId: string;
  biometricId: string | null;
  accessCardNo: string | null;
  suspended: boolean;
  roaming: boolean;
  /** Set when the gym is part of a multi-branch chain (shows the roaming toggle). */
  chainName: string | null;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(updateMemberAccess.bind(null, memberId), {});
  return (
    <form action={action} className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <label className="space-y-1">
          <span className="text-xs font-medium text-slate-400">Device PIN</span>
          <input name="biometricId" defaultValue={biometricId ?? ""} inputMode="numeric" placeholder="e.g. 17" className={input} />
        </label>
        <label className="space-y-1">
          <span className="text-xs font-medium text-slate-400">RFID card no.</span>
          <input name="accessCardNo" defaultValue={accessCardNo ?? ""} placeholder="Optional" className={input} />
        </label>
      </div>
      <label className="flex items-center gap-2 text-sm text-slate-300">
        <input type="checkbox" name="suspended" defaultChecked={suspended} className="h-4 w-4 accent-rose-500" />
        Suspend gate access (manual override)
      </label>
      {chainName && (
        <label className="flex items-center gap-2 text-sm text-slate-300">
          <input type="checkbox" name="isRoamingAllowed" defaultChecked={roaming} className="h-4 w-4 accent-cyan-500" />
          Allow check-in at all {chainName} branches
        </label>
      )}
      {state.error && <p className="text-xs text-rose-400">{state.error}</p>}
      {state.ok && <p className="text-xs text-emerald-400">{state.message}</p>}
      <button
        type="submit"
        disabled={pending}
        className="inline-flex h-9 items-center gap-2 rounded-lg border border-slate-700 px-3 text-sm font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50"
      >
        {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Save className="h-4 w-4" aria-hidden="true" />}
        Save access
      </button>
    </form>
  );
}
