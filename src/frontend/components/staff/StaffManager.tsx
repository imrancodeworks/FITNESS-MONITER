"use client";

import { useActionState, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, KeyRound, Loader2, Power, ShieldCheck, UserPlus } from "lucide-react";
import Modal from "@/frontend/components/ui/Modal";
import {
  createStaff,
  resetStaffPassword,
  setStaffActive,
  updateStaff,
  type StaffFormState,
} from "@/backend/actions/staff";
import { ROLE_LABELS, type RoleValue } from "@/shared/permissions";
import { cn } from "@/shared/utils";

export interface StaffRowData {
  id: string;
  name: string;
  email: string;
  role: RoleValue;
  trainerId: string | null;
  trainerName: string | null;
  isActive: boolean;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  manageable: boolean;
  isSelf: boolean;
}

export interface TrainerChoice {
  id: string;
  name: string;
  linkedUserId: string | null;
}

const input =
  "h-10 w-full rounded-lg border border-slate-700 bg-slate-950/60 px-3 text-sm text-slate-100 focus:ring-2 focus:ring-cyan-500/40 focus:outline-none";

const ROLE_TONE: Record<RoleValue, string> = {
  SUPER_ADMIN: "bg-fuchsia-500/15 text-fuchsia-300",
  CHAIN_OWNER: "bg-cyan-500/15 text-cyan-300",
  BRANCH_MANAGER: "bg-emerald-500/15 text-emerald-300",
  FRONT_DESK: "bg-slate-700/60 text-slate-200",
  TRAINER: "bg-violet-500/15 text-violet-300",
};

const ROLE_HELP: Record<RoleValue, string> = {
  SUPER_ADMIN: "Platform-wide access",
  CHAIN_OWNER: "All branches, HQ dashboard, branch switching",
  BRANCH_MANAGER: "Full control of this branch: settings, plans, payroll, staff",
  FRONT_DESK: "Attendance, members, payments, leads — no settings or P&L",
  TRAINER: "Own PT clients, session punch-off, own commission",
};

const lastLoginFmt = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "numeric", minute: "2-digit" });

/** One-time display of a temporary password with copy-to-clipboard. */
function TempPasswordPanel({ state, onDone }: { state: StaffFormState; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-4">
      <p className="flex items-center gap-2 text-sm text-emerald-300">
        <ShieldCheck className="h-4 w-4" aria-hidden="true" /> {state.message}
      </p>
      <div className="rounded-xl border border-slate-700 bg-slate-950/70 p-4">
        <p className="text-xs text-slate-500">Sign-in email</p>
        <p className="font-mono text-sm text-slate-100">{state.email}</p>
        <p className="mt-3 text-xs text-slate-500">Temporary password (shown only once)</p>
        <div className="mt-1 flex items-center gap-2">
          <code className="flex-1 rounded-lg bg-slate-900 px-3 py-2 font-mono text-lg tracking-wider text-cyan-300">{state.tempPassword}</code>
          <button
            type="button"
            onClick={async () => {
              await navigator.clipboard.writeText(state.tempPassword ?? "").catch(() => undefined);
              setCopied(true);
            }}
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800"
            aria-label="Copy temporary password"
          >
            {copied ? <Check className="h-4 w-4 text-emerald-400" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
          </button>
        </div>
      </div>
      <p className="text-xs text-slate-400">
        Hand this over in person or by phone — not on a group chat. They will be asked to choose their own password at first sign-in.
      </p>
      <button type="button" onClick={onDone} className="h-10 w-full rounded-lg bg-slate-800 text-sm font-semibold text-slate-100 hover:bg-slate-700">
        Done
      </button>
    </div>
  );
}

function CreateStaffForm({ roles, trainers, branchName, onDone }: { roles: RoleValue[]; trainers: TrainerChoice[]; branchName: string; onDone: () => void }) {
  const [state, action, pending] = useActionState<StaffFormState, FormData>(createStaff, {});
  const [role, setRole] = useState<RoleValue>(roles.includes("FRONT_DESK") ? "FRONT_DESK" : roles[0]!);
  if (state.ok && state.tempPassword) return <TempPasswordPanel state={state} onDone={onDone} />;
  const freeTrainers = trainers.filter((t) => !t.linkedUserId);
  return (
    <form action={action} className="space-y-3">
      <p className="text-xs text-slate-500">New login for <b className="text-slate-300">{branchName}</b></p>
      <label className="block space-y-1">
        <span className="text-xs font-medium text-slate-400">Full name *</span>
        <input name="name" required autoFocus className={input} />
      </label>
      <label className="block space-y-1">
        <span className="text-xs font-medium text-slate-400">Sign-in email *</span>
        <input name="email" type="email" required autoComplete="off" className={input} />
      </label>
      <fieldset className="space-y-2">
        <legend className="mb-1 text-xs font-medium text-slate-400">Role *</legend>
        {roles.map((r) => (
          <label
            key={r}
            className={cn(
              "flex cursor-pointer items-start gap-3 rounded-lg border p-3",
              role === r ? "border-cyan-500/50 bg-cyan-500/5" : "border-slate-800 hover:border-slate-700",
            )}
          >
            <input type="radio" name="role" value={r} checked={role === r} onChange={() => setRole(r)} className="mt-1 accent-cyan-500" />
            <span>
              <span className="block text-sm font-medium text-slate-100">{ROLE_LABELS[r]}</span>
              <span className="block text-xs text-slate-500">{ROLE_HELP[r]}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {role === "TRAINER" && (
        <label className="block space-y-1">
          <span className="text-xs font-medium text-slate-400">Trainer profile</span>
          <select name="trainerId" defaultValue={freeTrainers[0]?.id ?? ""} className={input}>
            <option value="">Not linked yet</option>
            {freeTrainers.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          <span className="text-[11px] text-slate-500">Links the login to their PT clients and commission.</span>
        </label>
      )}
      {state.error && <p role="alert" className="text-sm text-rose-400">{state.error}</p>}
      <button type="submit" disabled={pending} className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-cyan-500 font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-50">
        {pending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />} Create login
      </button>
    </form>
  );
}

function StaffRow({ row, roles, trainers, onTempPassword }: { row: StaffRowData; roles: RoleValue[]; trainers: TrainerChoice[]; onTempPassword: (s: StaffFormState) => void }) {
  const router = useRouter();
  const [state, action, saving] = useActionState<StaffFormState, FormData>(updateStaff.bind(null, row.id), {});
  const [role, setRole] = useState<RoleValue>(row.role);
  const [pending, startTransition] = useTransition();
  const [rowError, setRowError] = useState<string | null>(null);
  const trainerOptions = trainers.filter((t) => !t.linkedUserId || t.linkedUserId === row.id);

  const run = (fn: () => Promise<StaffFormState>) =>
    startTransition(async () => {
      const res = await fn();
      if (!res.ok) setRowError(res.error ?? "Failed");
      else {
        setRowError(null);
        if (res.tempPassword) onTempPassword(res);
      }
      router.refresh();
    });

  return (
    <tr className={cn("align-top hover:bg-slate-800/30", !row.isActive && "opacity-55")}>
      <td className="px-5 py-3">
        <div className="font-medium text-slate-100">
          {row.name} {row.isSelf && <span className="text-xs font-normal text-slate-500">(you)</span>}
        </div>
        <div className="font-mono text-[11px] text-slate-500">{row.email}</div>
        {row.mustChangePassword && row.isActive && <div className="mt-1 text-[11px] text-amber-300">Awaiting first sign-in</div>}
      </td>
      <td className="px-5 py-3">
        {row.manageable ? (
          <form action={action} className="flex flex-wrap items-center gap-2">
            <select
              name="role"
              value={role}
              onChange={(e) => setRole(e.target.value as RoleValue)}
              aria-label={`Role for ${row.name}`}
              className="h-9 rounded-lg border border-slate-700 bg-slate-950/60 px-2 text-sm text-slate-100"
            >
              {roles.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r]}
                </option>
              ))}
            </select>
            {role === "TRAINER" && (
              <select
                name="trainerId"
                defaultValue={row.trainerId ?? ""}
                aria-label={`Trainer profile for ${row.name}`}
                className="h-9 rounded-lg border border-slate-700 bg-slate-950/60 px-2 text-sm text-slate-100"
              >
                <option value="">Not linked</option>
                {trainerOptions.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            )}
            <button type="submit" disabled={saving} className="h-9 rounded-lg border border-slate-700 px-3 text-xs font-semibold text-slate-200 hover:bg-slate-800 disabled:opacity-50">
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : "Save"}
            </button>
            {state.error && <span className="w-full text-xs text-rose-400">{state.error}</span>}
            {state.ok && <span className="w-full text-xs text-emerald-400">{state.message}</span>}
          </form>
        ) : (
          <div>
            <span className={cn("inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold", ROLE_TONE[row.role])}>{ROLE_LABELS[row.role]}</span>
            {row.trainerName && <div className="mt-1 text-[11px] text-slate-500">Trainer: {row.trainerName}</div>}
          </div>
        )}
      </td>
      <td className="px-5 py-3 text-xs text-slate-400">{row.lastLoginAt ? lastLoginFmt.format(new Date(row.lastLoginAt)) : "Never"}</td>
      <td className="px-5 py-3 text-right">
        {row.manageable ? (
          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              disabled={pending || !row.isActive}
              onClick={() => {
                if (window.confirm(`Reset ${row.name}'s password? Their current password stops working now.`)) run(() => resetStaffPassword(row.id));
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-700 px-2.5 text-xs text-slate-300 hover:bg-slate-800 disabled:opacity-40"
            >
              <KeyRound className="h-3.5 w-3.5" aria-hidden="true" /> Reset password
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={() => {
                const msg = row.isActive
                  ? `Deactivate ${row.name}? They are signed out everywhere immediately.`
                  : `Reactivate ${row.name}?`;
                if (window.confirm(msg)) run(() => setStaffActive(row.id, !row.isActive));
              }}
              className={cn(
                "inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs disabled:opacity-40",
                row.isActive ? "border-slate-700 text-slate-300 hover:border-rose-500/50 hover:text-rose-300" : "border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10",
              )}
            >
              <Power className="h-3.5 w-3.5" aria-hidden="true" /> {row.isActive ? "Deactivate" : "Reactivate"}
            </button>
            {rowError && <span className="w-full text-right text-xs text-rose-400">{rowError}</span>}
          </div>
        ) : (
          <span className="text-xs text-slate-600">{row.isSelf ? "Your account" : "Managed above you"}</span>
        )}
      </td>
    </tr>
  );
}

export default function StaffManager({
  rows,
  roles,
  trainers,
  branchName,
}: {
  rows: StaffRowData[];
  roles: RoleValue[];
  trainers: TrainerChoice[];
  branchName: string;
}) {
  const [adding, setAdding] = useState(false);
  const [temp, setTemp] = useState<StaffFormState | null>(null);
  const [showInactive, setShowInactive] = useState(false);
  const visible = rows.filter((r) => showInactive || r.isActive);
  const inactiveCount = rows.filter((r) => !r.isActive).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="flex items-center gap-2 text-sm text-slate-400">
          <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} className="h-4 w-4 accent-cyan-500" />
          Show deactivated ({inactiveCount})
        </label>
        <button
          type="button"
          onClick={() => setAdding(true)}
          disabled={roles.length === 0}
          className="inline-flex h-10 items-center gap-2 rounded-lg bg-cyan-500 px-4 text-sm font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
        >
          <UserPlus className="h-4 w-4" aria-hidden="true" /> Add staff
        </button>
      </div>

      <section className="card-surface overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-800 bg-slate-900/50 text-xs tracking-wider text-slate-500 uppercase">
              <tr>
                <th className="px-5 py-3 font-medium">Staff member</th>
                <th className="px-5 py-3 font-medium">Role &amp; access</th>
                <th className="px-5 py-3 font-medium whitespace-nowrap">Last sign-in</th>
                <th className="px-5 py-3 text-right font-medium" aria-label="Actions" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {visible.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-5 py-10 text-center text-slate-500">
                    No staff logins yet.
                  </td>
                </tr>
              )}
              {visible.map((r) => (
                <StaffRow key={r.id} row={r} roles={roles} trainers={trainers} onTempPassword={setTemp} />
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {adding && (
        <Modal title="Add staff login" onClose={() => setAdding(false)}>
          <CreateStaffForm roles={roles} trainers={trainers} branchName={branchName} onDone={() => setAdding(false)} />
        </Modal>
      )}
      {temp && (
        <Modal title="Password reset" onClose={() => setTemp(null)}>
          <TempPasswordPanel state={temp} onDone={() => setTemp(null)} />
        </Modal>
      )}
    </div>
  );
}
