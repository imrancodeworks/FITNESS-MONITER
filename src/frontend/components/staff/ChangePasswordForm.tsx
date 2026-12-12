"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Loader2 } from "lucide-react";
import { changeOwnPassword, type PasswordChangeState } from "@/backend/actions/staff";

const input =
  "h-11 w-full rounded-lg border border-slate-700 bg-slate-950/60 px-3 text-sm text-slate-100 focus:ring-2 focus:ring-cyan-500/40 focus:outline-none";

export default function ChangePasswordForm({ cancelHref }: { cancelHref: string | null }) {
  const [state, action, pending] = useActionState<PasswordChangeState, FormData>(changeOwnPassword, {});
  return (
    <form action={action} className="card-surface space-y-4 p-6">
      <label className="block space-y-1">
        <span className="text-xs font-medium text-slate-400">Current (or temporary) password</span>
        <input name="current" type="password" required autoComplete="current-password" className={input} />
      </label>
      <label className="block space-y-1">
        <span className="text-xs font-medium text-slate-400">New password</span>
        <input name="next" type="password" required minLength={10} autoComplete="new-password" className={input} />
      </label>
      <label className="block space-y-1">
        <span className="text-xs font-medium text-slate-400">Confirm new password</span>
        <input name="confirm" type="password" required minLength={10} autoComplete="new-password" className={input} />
      </label>
      {state.error && <p role="alert" className="text-sm text-rose-400">{state.error}</p>}
      <button type="submit" disabled={pending} className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-cyan-500 font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-50">
        {pending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />} Save password
      </button>
      {cancelHref && (
        <Link prefetch={false} href={cancelHref} className="block text-center text-sm text-slate-400 hover:text-slate-200">
          Cancel
        </Link>
      )}
    </form>
  );
}
