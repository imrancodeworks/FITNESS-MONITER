"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Pencil, Undo2, Wallet } from "lucide-react";
import Modal from "@/frontend/components/ui/Modal";
import { useConfirm } from "@/frontend/components/ui/Confirm";
import { runPayroll, saveSalary, undoPayrollPayment, type PayrollResult } from "@/backend/actions/payroll";
import { actionErrorMessage } from "@/shared/action-error";
import { payrollTotal, salaryForDays, type PayrollRow, type PayType } from "@/shared/payroll";
import { formatINR } from "@/shared/payments";
import { cn } from "@/shared/utils";

const input = "h-10 rounded-lg border border-slate-700 bg-slate-950/60 px-3 text-sm text-slate-100 focus:ring-2 focus:ring-cyan-500/40 focus:outline-none";
const MODES = [["BANK_TRANSFER", "Bank transfer"], ["UPI", "UPI (GPay, PhonePe…)"], ["CASH", "Cash"], ["CARD", "Card"]] as const;
type Mode = (typeof MODES)[number][0];
const modeLabel = (m: string) => MODES.find(([k]) => k === m)?.[1] ?? m;

export default function PayrollSheet({ month, monthLabel, rows, canRun, defaultBonus, defaultBonusNote }: {
  month: string;
  monthLabel: string;
  rows: PayrollRow[];
  canRun: boolean;
  defaultBonus: number;
  defaultBonusNote: string;
}) {
  const router = useRouter();
  const [dialog, ask] = useConfirm();
  const [pending, start] = useTransition();
  const [result, setResult] = useState<PayrollResult | null>(null);
  const [mode, setMode] = useState<Mode>("BANK_TRANSFER");
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  // Bonus per person; anyone not listed gets the common bonus from Settings.
  const [bonuses, setBonuses] = useState<Record<string, string>>({});
  const [target, setTarget] = useState("ALL");
  const [bonusAmount, setBonusAmount] = useState("");
  const [bonusNote, setBonusNote] = useState(defaultBonusNote);
  const [editing, setEditing] = useState<PayrollRow | null>(null);

  const unpaid = rows.filter((r) => !r.paid);
  const bonusText = (r: PayrollRow) => bonuses[r.key] ?? String(defaultBonus);
  const bonusOf = (r: PayrollRow) => (r.paid ? r.paid.bonus : Math.max(0, Number(bonusText(r)) || 0));
  // Days actually worked; anyone not listed gets the days they were employed this month.
  const [workedDays, setWorkedDays] = useState<Record<string, string>>({});
  const changedDays = (r: PayrollRow) => (workedDays[r.key] === undefined || workedDays[r.key] === "" ? null : Math.min(r.monthDays, Math.max(0, Math.floor(Number(workedDays[r.key]) || 0))));
  const salaryOf = (r: PayrollRow) => {
    if (r.paid) return r.paid.baseSalary;
    const days = changedDays(r);
    return days === null ? r.salary : salaryForDays({ payType: r.payType, monthlyRate: r.monthlyRate, dailyRate: r.dailyRate, joinedOn: new Date(), leftOn: null }, month, days);
  };
  const commissionOf = (r: PayrollRow) => r.paid?.commission ?? r.commission;
  const totalOf = (r: PayrollRow) => r.paid?.total ?? payrollTotal(salaryOf(r), r.commission, bonusOf(r));
  const selected = unpaid.filter((r) => !skipped.has(r.key) && totalOf(r) > 0);
  const sum = (list: PayrollRow[]) => list.reduce((a, r) => a + totalOf(r), 0);

  const act = (work: () => Promise<PayrollResult>) =>
    start(async () => {
      try {
        const res = await work();
        setResult(res);
        if (res.ok) router.refresh();
      } catch (e) {
        setResult({ ok: false, error: actionErrorMessage(e, "Something went wrong. Please try again.") });
      }
    });

  const applyBonus = () => {
    const keys = target === "ALL" ? unpaid.map((r) => r.key) : [target];
    setBonuses((b) => ({ ...b, ...Object.fromEntries(keys.map((k) => [k, bonusAmount])) }));
    setBonusAmount("");
  };

  const run = async () => {
    const answer = await ask({
      title: `Run payroll for ${monthLabel}?`,
      message: `${selected.length} employee${selected.length === 1 ? "" : "s"}, ${formatINR(sum(selected))} by ${modeLabel(mode)}. This records them as paid. It does not send money.`,
      okLabel: "OK, record payment",
    });
    if (answer !== "ok") return;
    act(() => runPayroll({ month, paymentMode: mode, bonusNote, items: selected.map((r) => ({ key: r.key, bonus: bonusOf(r), days: changedDays(r) })) }));
  };

  const undo = async (r: PayrollRow) => {
    const answer = await ask({
      title: `Undo payment to ${r.name}?`,
      message: `The ${formatINR(r.paid!.total)} record for ${monthLabel} is removed so you can pay again.`,
      okLabel: "OK, undo",
    });
    if (answer === "ok") act(() => undoPayrollPayment(r.paid!.id));
  };

  const toggle = (key: string, on: boolean) =>
    setSkipped((s) => {
      const next = new Set(s);
      if (on) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <div className="space-y-4">
      {dialog}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4 print:hidden">
        {[
          ["Employees", String(rows.length), `${rows.length - unpaid.length} paid`],
          ["Total for month", formatINR(sum(rows)), "salary + commission + bonus"],
          ["Already paid", formatINR(sum(rows.filter((r) => r.paid))), monthLabel],
          ["Still to pay", formatINR(sum(unpaid)), `${unpaid.length} employee${unpaid.length === 1 ? "" : "s"}`],
        ].map(([label, value, hint]) => (
          <div key={label} className="card-surface p-4">
            <p className="text-xs tracking-wider text-slate-400 uppercase">{label}</p>
            <p className="tabular mt-1 text-xl font-bold text-slate-100">{value}</p>
            <p className="mt-0.5 text-xs text-slate-400">{hint}</p>
          </div>
        ))}
      </div>

      {canRun && unpaid.length > 0 && (
        <div className="card-surface flex flex-col gap-3 p-4 lg:flex-row lg:flex-wrap lg:items-end print:hidden">
          <label className="flex flex-col gap-1 text-xs text-slate-300">
            Bonus for
            <select aria-label="Bonus for" value={target} onChange={(e) => setTarget(e.target.value)} className={input}>
              <option value="ALL">All employees</option>
              {unpaid.map((r) => (
                <option key={r.key} value={r.key}>{r.name} ({r.roleLabel})</option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-slate-300">
            Bonus amount (₹)
            <input type="number" min={0} step={100} value={bonusAmount} onChange={(e) => setBonusAmount(e.target.value)} className={cn(input, "lg:w-32")} />
          </label>
          <button type="button" onClick={applyBonus} disabled={bonusAmount === ""} className="h-10 rounded-lg border border-slate-600 px-4 text-sm font-medium text-slate-100 hover:bg-slate-800 disabled:opacity-50">
            Apply bonus
          </button>
          <label className="flex min-w-40 flex-1 flex-col gap-1 text-xs text-slate-300">
            Bonus note
            <input value={bonusNote} maxLength={120} onChange={(e) => setBonusNote(e.target.value)} placeholder="Festival bonus, gratuity…" className={input} />
          </label>
          <label className="flex flex-col gap-1 text-xs text-slate-300">
            Paid by
            <select aria-label="Paid by" value={mode} onChange={(e) => setMode(e.target.value as Mode)} className={input}>
              {MODES.map(([k, label]) => (
                <option key={k} value={k}>{label}</option>
              ))}
            </select>
          </label>
          <button type="button" onClick={run} disabled={pending || !selected.length} className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-emerald-500 px-5 text-sm font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50">
            {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Wallet className="h-4 w-4" aria-hidden="true" />}
            Run payroll ({selected.length})
          </button>
        </div>
      )}

      {result && (
        <p role={result.ok ? "status" : "alert"} className={cn("rounded-lg border px-4 py-2 text-sm print:hidden", result.ok ? "border-emerald-500/40 text-emerald-300" : "border-rose-500/40 text-rose-300")}>
          {result.ok ? result.message : result.error}
        </p>
      )}

      <section className="card-surface overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm whitespace-nowrap">
            <thead className="border-b border-slate-800 bg-slate-900/50 text-xs tracking-wider text-slate-400 uppercase">
              <tr>
                <th className="px-4 py-3 font-medium">Employee</th>
                <th className="px-4 py-3 text-right font-medium">Salary</th>
                <th className="px-4 py-3 text-right font-medium">PT commission</th>
                <th className="px-4 py-3 text-right font-medium">Bonus</th>
                <th className="px-4 py-3 text-right font-medium">Total</th>
                <th className="px-4 py-3 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {rows.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-slate-400">No trainers or staff for {monthLabel}. Add them under Trainers &amp; PT or Staff.</td>
                </tr>
              )}
              {rows.map((r) => (
                <tr key={r.key}>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      {canRun && (
                        <input type="checkbox" aria-label={`Include ${r.name}`} disabled={!!r.paid} checked={!r.paid && !skipped.has(r.key)} onChange={(e) => toggle(r.key, e.target.checked)} className="h-4 w-4 accent-emerald-500 print:hidden" />
                      )}
                      <div>
                        <div className="font-medium text-slate-100">{r.name}</div>
                        <div className="text-xs text-slate-400">{r.roleLabel}{r.commissionPercent !== null && ` · ${r.commissionPercent}% PT`}</div>
                      </div>
                    </div>
                  </td>
                  <td className="tabular px-4 py-3 text-right text-slate-200">
                    <span className="inline-flex items-center gap-1.5">
                      {formatINR(salaryOf(r))}
                      {canRun && !r.paid && (
                        <button type="button" onClick={() => setEditing(r)} aria-label={`Set salary for ${r.name}`} title="Set salary" className="rounded p-1.5 text-slate-300 hover:bg-slate-800 print:hidden">
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </span>
                    <div className="flex items-center justify-end gap-1 text-xs text-slate-400">
                      {r.payType === "DAILY" && <span>{formatINR(r.dailyRate)} ×</span>}
                      {canRun && !r.paid ? (
                        <input type="number" min={0} max={r.monthDays} step={1} aria-label={`Days worked by ${r.name}`} value={workedDays[r.key] ?? String(r.days)} onChange={(e) => setWorkedDays((d) => ({ ...d, [r.key]: e.target.value }))} className="h-7 w-14 rounded border border-slate-700 bg-slate-950/60 px-1 text-right text-slate-100" />
                      ) : (
                        <span>{r.days}</span>
                      )}
                      <span>{r.payType === "DAILY" ? "days" : `of ${r.monthDays} days`}</span>
                    </div>
                  </td>
                  <td className="tabular px-4 py-3 text-right text-slate-200">
                    {r.type === "TRAINER" ? formatINR(commissionOf(r)) : "—"}
                    {r.type === "TRAINER" && !r.paid && (
                      <div className="text-xs text-slate-400">
                        {r.sessions} session{r.sessions === 1 ? "" : "s"} done{r.pendingCommission > 0 && ` · ${formatINR(r.pendingCommission)} pending`}
                      </div>
                    )}
                  </td>
                  <td className="tabular px-4 py-3 text-right text-slate-200">
                    {canRun && !r.paid ? (
                      <input type="number" min={0} step={100} aria-label={`Bonus for ${r.name}`} value={bonusText(r)} onChange={(e) => setBonuses((b) => ({ ...b, [r.key]: e.target.value }))} className={cn(input, "h-9 w-28 text-right")} />
                    ) : (
                      formatINR(bonusOf(r))
                    )}
                    {r.paid?.bonusNote && <div className="text-xs text-slate-400">{r.paid.bonusNote}</div>}
                  </td>
                  <td className="tabular px-4 py-3 text-right font-bold text-slate-100">{formatINR(totalOf(r))}</td>
                  <td className="px-4 py-3">
                    {r.paid ? (
                      <div className="flex items-center gap-2">
                        <span className="rounded bg-emerald-500/15 px-2 py-0.5 text-xs font-semibold text-emerald-300">Paid · {modeLabel(r.paid.paymentMode)}</span>
                        {canRun && (
                          <button type="button" disabled={pending} onClick={() => undo(r)} className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-xs text-slate-300 hover:bg-slate-800 print:hidden">
                            <Undo2 className="h-3.5 w-3.5" aria-hidden="true" /> Undo
                          </button>
                        )}
                      </div>
                    ) : totalOf(r) > 0 ? (
                      <span className="rounded bg-amber-500/15 px-2 py-0.5 text-xs font-semibold text-amber-300">To pay</span>
                    ) : (
                      <span className="text-xs text-slate-400">Set a salary</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <p className="text-xs text-slate-400">
        PT commission is earned as each session is marked done. “Pending” is the commission still waiting on sessions not yet delivered.
        Payroll records what you paid; it does not move money. Staff salaries and bonuses paid here appear in Profit &amp; Loss, so do not add them again as expenses.
      </p>

      {editing && (
        <SalaryForm
          row={editing}
          onClose={() => setEditing(null)}
          onSaved={(res) => {
            setEditing(null);
            setResult(res);
            router.refresh();
          }}
        />
      )}
    </div>
  );
}

function SalaryForm({ row, onClose, onSaved }: { row: PayrollRow; onClose: () => void; onSaved: (r: PayrollResult) => void }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  const [payType, setPayType] = useState<PayType>(row.payType);
  const save = (fd: FormData) =>
    start(async () => {
      try {
        const res = await saveSalary({
          type: row.type, id: row.id, commissionPercent: row.type === "TRAINER" ? Number(fd.get("commission")) : null,
          payType, salary: Number(fd.get("salary") ?? row.monthlyRate), dailyRate: Number(fd.get("dailyRate") ?? row.dailyRate),
          joinedOn: String(fd.get("joinedOn")), leftOn: String(fd.get("leftOn") ?? "") || null,
        });
        if (res.ok) onSaved(res);
        else setError(res.error ?? "Could not save.");
      } catch (e) {
        setError(actionErrorMessage(e, "Could not save."));
      }
    });
  return (
    <Modal title={`Salary · ${row.name}`} onClose={onClose}>
      <form className="space-y-3" action={save}>
        <label className="block space-y-1 text-xs text-slate-300">
          Paid
          <select value={payType} onChange={(e) => setPayType(e.target.value as PayType)} className={cn(input, "w-full")}>
            <option value="MONTHLY">Monthly salary</option>
            <option value="DAILY">Per day worked</option>
          </select>
        </label>
        {payType === "MONTHLY" ? (
          <label key="m" className="block space-y-1 text-xs text-slate-300">
            Fixed monthly salary (₹)
            <input name="salary" type="number" min={0} step="0.01" required autoFocus defaultValue={row.monthlyRate} className={cn(input, "w-full")} />
          </label>
        ) : (
          <label key="d" className="block space-y-1 text-xs text-slate-300">
            Rate per day (₹)
            <input name="dailyRate" type="number" min={0} step="0.01" required autoFocus defaultValue={row.dailyRate} className={cn(input, "w-full")} />
          </label>
        )}
        <div className="grid grid-cols-2 gap-2">
          <label className="block space-y-1 text-xs text-slate-300">
            Joining date
            <input name="joinedOn" type="date" required defaultValue={row.joinedOn ?? ""} className={cn(input, "w-full")} />
          </label>
          <label className="block space-y-1 text-xs text-slate-300">
            Last working day (if left)
            <input name="leftOn" type="date" defaultValue={row.leftOn ?? ""} className={cn(input, "w-full")} />
          </label>
        </div>
        {row.type === "TRAINER" && (
          <label className="block space-y-1 text-xs text-slate-300">
            PT commission (%), for packages sold from now on
            <input name="commission" type="number" min={0} max={100} step="0.5" required defaultValue={row.commissionPercent ?? 20} className={cn(input, "w-full")} />
          </label>
        )}
        {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="h-10 rounded-lg border border-slate-600 px-4 text-sm text-slate-100">Cancel</button>
          <button type="submit" disabled={pending} className="h-10 rounded-lg bg-cyan-500 px-4 text-sm font-semibold text-slate-950 disabled:opacity-50">OK, save</button>
        </div>
      </form>
    </Modal>
  );
}
