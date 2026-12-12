"use client";

import { useState, useTransition } from "react";
import { ShieldCheck } from "lucide-react";
import { saveRolePermissions } from "@/backend/actions/staff";

export interface RolePermissionGroup {
  role: string;
  roleLabel: string;
  items: Array<{ capability: string; label: string; help: string; enabled: boolean; isDefault: boolean }>;
}

/** Gym admin chooses what each employee role may do. Saved per branch; audited. */
export default function RolePermissionsPanel({ groups }: { groups: RolePermissionGroup[] }) {
  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900/40 p-5">
      <div className="flex items-start gap-3">
        <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" aria-hidden="true" />
        <div>
          <h2 className="text-lg font-semibold">Employee access</h2>
          <p className="mt-1 text-sm text-slate-400">Decide what your employees can see and do. Changes apply on their next click — no sign-out needed. Settings, staff logins and branches always stay admin-only.</p>
        </div>
      </div>
      <div className="mt-5 grid gap-5 lg:grid-cols-2">
        {groups.map((group) => <RoleGroup key={group.role} group={group} />)}
      </div>
    </section>
  );
}

function RoleGroup({ group }: { group: RolePermissionGroup }) {
  const [values, setValues] = useState<Record<string, boolean>>(() => Object.fromEntries(group.items.map((item) => [item.capability, item.enabled])));
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const dirty = group.items.some((item) => values[item.capability] !== item.enabled);

  function save() {
    setMessage(null);
    start(async () => {
      const result = await saveRolePermissions(group.role, values);
      setMessage(result.ok ? { ok: true, text: result.message ?? "Saved." } : { ok: false, text: result.error ?? "Could not save." });
    });
  }

  return (
    <div className="rounded-xl border border-slate-800 p-4">
      <h3 className="font-medium">{group.roleLabel}</h3>
      <ul className="mt-3 space-y-2">
        {group.items.map((item) => (
          <li key={item.capability}>
            <label className="flex cursor-pointer items-start justify-between gap-3 rounded-lg px-2 py-2 hover:bg-slate-800/50">
              <span>
                <span className="text-sm font-medium">{item.label}</span>
                {!item.isDefault && <span className="ml-2 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-300">extra</span>}
                <span className="block text-xs text-slate-500">{item.help}</span>
              </span>
              <input
                type="checkbox"
                role="switch"
                aria-checked={values[item.capability]}
                checked={values[item.capability] ?? false}
                disabled={pending}
                onChange={(e) => setValues((prev) => ({ ...prev, [item.capability]: e.target.checked }))}
                className="mt-1 size-5 shrink-0 accent-emerald-500"
              />
            </label>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex items-center justify-between gap-3">
        {message ? <p role={message.ok ? "status" : "alert"} className={`text-xs ${message.ok ? "text-emerald-400" : "text-rose-400"}`}>{message.text}</p> : <span />}
        <button type="button" onClick={save} disabled={!dirty || pending} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40">
          {pending ? "Saving…" : "Save access"}
        </button>
      </div>
    </div>
  );
}
