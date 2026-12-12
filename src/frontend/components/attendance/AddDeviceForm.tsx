"use client";

import { useActionState } from "react";
import { Loader2, Plus } from "lucide-react";
import { addDevice, type FormState } from "@/backend/actions/devices";

const input =
  "h-10 w-full rounded-lg border border-slate-700 bg-slate-950/60 px-3 text-sm text-slate-100 focus:ring-2 focus:ring-cyan-500/40 focus:outline-none";

export default function AddDeviceForm() {
  const [state, action, pending] = useActionState<FormState, FormData>(addDevice, {});
  return (
    <form action={action} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1">
          <span className="text-xs font-medium text-slate-400">Serial number (SN)</span>
          <input name="serialNumber" required placeholder="e.g. CQZ7224560123" className={`${input} font-mono uppercase`} />
        </label>
        <label className="space-y-1">
          <span className="text-xs font-medium text-slate-400">Device name</span>
          <input name="deviceName" required placeholder="Main Turnstile Gate 1" className={input} />
        </label>
        <label className="space-y-1">
          <span className="text-xs font-medium text-slate-400">Model</span>
          <input name="deviceModel" placeholder="eSSL K90 Pro / ZKTeco SilkBio" className={input} />
        </label>
        <label className="space-y-1">
          <span className="text-xs font-medium text-slate-400">Lock to public IP (optional)</span>
          <input name="ipAddress" placeholder="Gym's static IP" className={`${input} font-mono`} />
        </label>
      </div>
      {state.error && <p className="text-sm text-rose-400">{state.error}</p>}
      {state.ok && <p className="text-sm text-emerald-400">{state.message}</p>}
      <button
        type="submit"
        disabled={pending}
        className="inline-flex h-10 items-center gap-2 rounded-lg bg-cyan-500 px-4 text-sm font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
      >
        {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Plus className="h-4 w-4" aria-hidden="true" />}
        Register device
      </button>
    </form>
  );
}
