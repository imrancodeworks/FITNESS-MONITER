"use client";

import { useActionState, useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Dumbbell, Loader2, PackagePlus, Undo2, UserPlus } from "lucide-react";
import Modal from "@/frontend/components/ui/Modal";
import {
  assignPtPackage,
  cancelPtPackage,
  createTrainer,
  logPtSession,
  undoLastPtSession,
  type TrainerFormState,
} from "@/backend/actions/trainers";
import { ptCommission } from "@/shared/crm";
import { formatINR } from "@/shared/payments";
import { cn } from "@/shared/utils";

const input =
  "h-10 w-full rounded-lg border border-slate-700 bg-slate-950/60 px-3 text-sm text-slate-100 focus:ring-2 focus:ring-cyan-500/40 focus:outline-none";

export interface TrainerOption {
  id: string;
  name: string;
  ptCommissionPercent: number;
}

export interface MemberOption {
  id: string;
  label: string;
}

const PACKS = [
  { sessions: 12, days: 45 },
  { sessions: 24, days: 90 },
  { sessions: 36, days: 120 },
] as const;

function AddTrainerForm({ onDone, defaultCommission }: { onDone: () => void; defaultCommission: number }) {
  const [state, action, pending] = useActionState<TrainerFormState, FormData>(createTrainer, {});
  useEffect(() => {
    if (state.ok) onDone();
  }, [state.ok, onDone]);
  return (
    <form action={action} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1 sm:col-span-2">
          <span className="text-xs font-medium text-slate-400">Name *</span>
          <input name="name" required autoFocus className={input} />
        </label>
        <label className="space-y-1">
          <span className="text-xs font-medium text-slate-400">Mobile (India) *</span>
          <input name="phone" required inputMode="numeric" placeholder="98765 43210" className={input} />
        </label>
        <label className="space-y-1">
          <span className="text-xs font-medium text-slate-400">Email</span>
          <input name="email" type="email" className={input} />
        </label>
        <label className="space-y-1 sm:col-span-2">
          <span className="text-xs font-medium text-slate-400">Specialization</span>
          <input name="specialization" placeholder="Strength, fat loss, yoga…" className={input} />
        </label>
        <label className="space-y-1">
          <span className="text-xs font-medium text-slate-400">Base monthly salary (₹)</span>
          <input name="baseMonthlySalary" type="number" min={0} step={500} defaultValue={0} className={input} />
        </label>
        <label className="space-y-1">
          <span className="text-xs font-medium text-slate-400">Joining date (empty = today)</span>
          <input name="joinedOn" type="date" className={input} />
        </label>
        <label className="space-y-1">
          <span className="text-xs font-medium text-slate-400">PT commission (%)</span>
          <input name="ptCommissionPercent" type="number" min={0} max={100} step={0.5} defaultValue={defaultCommission} className={input} />
        </label>
      </div>
      {state.error && <p role="alert" className="text-sm text-rose-400">{state.error}</p>}
      <button type="submit" disabled={pending} className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-cyan-500 font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-50">
        {pending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />} Save trainer
      </button>
    </form>
  );
}

function AssignPackageForm({
  trainers,
  members,
  today,
  defaultTrainerId,
  onDone,
}: {
  trainers: TrainerOption[];
  members: MemberOption[];
  today: string;
  defaultTrainerId?: string;
  onDone: () => void;
}) {
  const [state, action, pending] = useActionState<TrainerFormState, FormData>(assignPtPackage, {});
  const [trainerId, setTrainerId] = useState(defaultTrainerId ?? trainers[0]?.id ?? "");
  const [sessions, setSessions] = useState(12);
  const [validity, setValidity] = useState(45);
  const [fee, setFee] = useState("");
  const [memberFilter, setMemberFilter] = useState("");

  useEffect(() => {
    if (state.ok) onDone();
  }, [state.ok, onDone]);

  const trainer = trainers.find((t) => t.id === trainerId);
  const feeNum = Number(fee) || 0;
  const commission = trainer ? ptCommission(feeNum, trainer.ptCommissionPercent) : 0;
  const visibleMembers = useMemo(() => {
    const q = memberFilter.trim().toLowerCase();
    return q ? members.filter((m) => m.label.toLowerCase().includes(q)).slice(0, 200) : members.slice(0, 200);
  }, [members, memberFilter]);

  return (
    <form action={action} className="space-y-3">
      <label className="block space-y-1">
        <span className="text-xs font-medium text-slate-400">Member *</span>
        <input
          value={memberFilter}
          onChange={(e) => setMemberFilter(e.target.value)}
          placeholder="Type to filter by name or ID…"
          className={cn(input, "mb-1.5")}
          aria-label="Filter members"
        />
        <select name="memberId" required size={5} className={cn(input, "h-auto py-1")}>
          {visibleMembers.map((m) => (
            <option key={m.id} value={m.id} className="py-1">
              {m.label}
            </option>
          ))}
        </select>
      </label>
      <label className="block space-y-1">
        <span className="text-xs font-medium text-slate-400">Trainer *</span>
        <select name="trainerId" required value={trainerId} onChange={(e) => setTrainerId(e.target.value)} className={input}>
          {trainers.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name} · {t.ptCommissionPercent}% commission
            </option>
          ))}
        </select>
      </label>
      <div>
        <span className="text-xs font-medium text-slate-400">Session pack *</span>
        <div className="mt-1 grid grid-cols-4 gap-2">
          {PACKS.map((p) => (
            <button
              key={p.sessions}
              type="button"
              onClick={() => {
                setSessions(p.sessions);
                setValidity(p.days);
              }}
              aria-pressed={sessions === p.sessions}
              className={cn(
                "h-10 rounded-lg border text-sm font-semibold",
                sessions === p.sessions ? "border-cyan-500/60 bg-cyan-500/10 text-cyan-300" : "border-slate-700 text-slate-300 hover:bg-slate-800",
              )}
            >
              {p.sessions}
            </button>
          ))}
          <input
            name="totalSessions"
            type="number"
            min={1}
            max={200}
            value={sessions}
            onChange={(e) => setSessions(Number(e.target.value) || 0)}
            aria-label="Custom session count"
            className={cn(input, "text-center")}
          />
        </div>
      </div>
      <div className="grid grid-cols-3 gap-3">
        <label className="space-y-1">
          <span className="text-xs font-medium text-slate-400">Package fee (₹) *</span>
          <input name="packageFee" type="number" min={0} step={100} required value={fee} onChange={(e) => setFee(e.target.value)} className={input} />
        </label>
        <label className="space-y-1">
          <span className="text-xs font-medium text-slate-400">Start</span>
          <input name="startDate" type="date" required defaultValue={today} className={input} />
        </label>
        <label className="space-y-1">
          <span className="text-xs font-medium text-slate-400">Valid (days)</span>
          <input name="validityDays" type="number" min={7} max={365} value={validity} onChange={(e) => setValidity(Number(e.target.value) || 0)} className={input} />
        </label>
      </div>

      <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-3 text-sm">
        <div className="flex justify-between text-slate-300">
          <span>Trainer commission ({trainer?.ptCommissionPercent ?? 0}%)</span>
          <span className="font-semibold text-emerald-300 tabular">{formatINR(commission)}</span>
        </div>
        <div className="mt-1 flex justify-between text-xs text-slate-500">
          <span>Credited per session delivered</span>
          <span className="tabular">{formatINR(sessions > 0 ? commission / sessions : 0)} × {sessions}</span>
        </div>
        <div className="mt-1 flex justify-between text-xs text-slate-500">
          <span>Gym keeps</span>
          <span className="tabular">{formatINR(Math.max(feeNum - commission, 0))}</span>
        </div>
      </div>

      <label className="flex items-center gap-2 text-sm text-slate-300">
        <input type="checkbox" name="collectNow" defaultChecked className="h-4 w-4 accent-emerald-500" />
        Collect the package fee now (payment desk + GST receipt)
      </label>
      {state.error && <p role="alert" className="text-sm text-rose-400">{state.error}</p>}
      <button
        type="submit"
        disabled={pending || !trainers.length}
        className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-emerald-500 font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
      >
        {pending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />} Assign package
      </button>
    </form>
  );
}

export function TrainerToolbar({
  trainers,
  members,
  today,
  canManageTrainers = true,
  defaultCommission = 20,
}: {
  trainers: TrainerOption[];
  members: MemberOption[];
  today: string;
  canManageTrainers?: boolean;
  defaultCommission?: number;
}) {
  const [open, setOpen] = useState<"trainer" | "package" | null>(null);
  const close = () => setOpen(null);
  return (
    <div className="flex flex-wrap gap-2">
      {canManageTrainers && <button
        type="button"
        onClick={() => setOpen("trainer")}
        className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-700 px-4 text-sm font-medium text-slate-200 hover:bg-slate-800"
      >
        <UserPlus className="h-4 w-4" aria-hidden="true" /> Add trainer
      </button>}
      <button
        type="button"
        onClick={() => setOpen("package")}
        disabled={!trainers.length}
        className="inline-flex h-10 items-center gap-2 rounded-lg bg-cyan-500 px-4 text-sm font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
      >
        <PackagePlus className="h-4 w-4" aria-hidden="true" /> Assign PT package
      </button>
      {open === "trainer" && (
        <Modal title="Add trainer" onClose={close}>
          <AddTrainerForm onDone={close} defaultCommission={defaultCommission} />
        </Modal>
      )}
      {open === "package" && (
        <Modal title="Assign PT package" onClose={close}>
          <AssignPackageForm trainers={trainers} members={members} today={today} onDone={close} />
        </Modal>
      )}
    </div>
  );
}

/** One-tap session punch-off with a short undo for mis-taps. */
export function SessionPunchButton({ packageId, remaining }: { packageId: string; remaining: number }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [canUndo, setCanUndo] = useState(false);

  const punch = () =>
    startTransition(async () => {
      const res = await logPtSession(packageId);
      if (res.ok) {
        setMessage({ tone: "ok", text: res.completed ? "Package completed 🎉" : `Session ${res.sessionNumber} logged` });
        setCanUndo(true);
      } else {
        setMessage({ tone: "error", text: res.error ?? "Failed" });
      }
      router.refresh();
    });

  const undo = () =>
    startTransition(async () => {
      const res = await undoLastPtSession(packageId);
      setMessage(res.ok ? { tone: "ok", text: "Undone" } : { tone: "error", text: res.error ?? "Failed" });
      setCanUndo(false);
      router.refresh();
    });

  return (
    <div className="flex items-center justify-end gap-2">
      {message && <span className={cn("text-xs", message.tone === "ok" ? "text-emerald-400" : "text-rose-400")}>{message.text}</span>}
      {canUndo && (
        <button
          type="button"
          onClick={undo}
          disabled={pending}
          className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-700 px-2 text-xs text-slate-300 hover:bg-slate-800 disabled:opacity-50"
        >
          <Undo2 className="h-3.5 w-3.5" aria-hidden="true" /> Undo
        </button>
      )}
      <button
        type="button"
        onClick={punch}
        disabled={pending || remaining <= 0}
        className="inline-flex h-8 items-center gap-1.5 rounded-md bg-emerald-500 px-3 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-40"
      >
        {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Check className="h-3.5 w-3.5" aria-hidden="true" />}
        Session done
      </button>
    </div>
  );
}

/** Cancelling stops further commission accrual — confirm before doing it. */
export function CancelPackageButton({ packageId, memberName }: { packageId: string; memberName: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() => {
        if (!window.confirm(`Cancel ${memberName}'s PT package? Remaining sessions will be forfeited.`)) return;
        startTransition(async () => {
          await cancelPtPackage(packageId);
          router.refresh();
        });
      }}
      className="h-8 rounded-md px-2 text-xs text-slate-500 hover:bg-rose-500/10 hover:text-rose-300 disabled:opacity-50"
    >
      Cancel
    </button>
  );
}

export function EmptyTrainers() {
  return (
    <div className="card-surface p-10 text-center text-sm text-slate-400">
      <Dumbbell className="mx-auto mb-3 h-10 w-10 text-slate-600" aria-hidden="true" />
      No trainers yet. Add your first trainer to start selling PT packages.
    </div>
  );
}
