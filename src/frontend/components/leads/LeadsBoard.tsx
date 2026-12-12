"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useMemo, useOptimistic, useState, useTransition, type DragEvent } from "react";
import {
  BellRing,
  CalendarClock,
  Kanban,
  Loader2,
  Phone,
  Plus,
  Search,
  Table2,
  Target,
  UserCheck,
  X,
} from "lucide-react";

import WhatsAppButton from "@/frontend/components/WhatsAppButton";
import Modal from "@/frontend/components/ui/Modal";
import { createLead, markLeadContacted, updateLeadStatus, type LeadFormState } from "@/backend/actions/leads";
import {
  FITNESS_GOALS,
  LEAD_SOURCES,
  LEAD_SOURCE_LABELS,
  type LeadSourceValue,
  LEAD_STATUSES,
  LEAD_STATUS_LABELS,
  LEAD_STATUS_TONE,
  LOST_REASONS,
  formatTrialDate,
  leadFollowUpText,
  needsFollowUpToday,
  type LeadDTO,
  type LeadStatusValue,
} from "@/shared/crm";
import { waMeLink } from "@/shared/messages";
import { formatINR } from "@/shared/payments";
import { cn } from "@/shared/utils";

type View = "kanban" | "table";
type QuickFilter = "all" | "trial" | "followup" | "won" | "lost";

interface Props {
  leads: LeadDTO[];
  trainers: { id: string; name: string }[];
  gymName: string;
  initialView: View;
  nowIso: string;
}

type PendingMove =
  | { kind: "trial"; lead: LeadDTO }
  | { kind: "lost"; lead: LeadDTO };

const input =
  "h-10 w-full rounded-lg border border-slate-700 bg-slate-950/60 px-3 text-sm text-slate-100 focus:ring-2 focus:ring-cyan-500/40 focus:outline-none";

function displayPhone(e164: string): string {
  const d = e164.replace(/^\+91/, "");
  return /^\d{10}$/.test(d) ? `+91 ${d.slice(0, 5)} ${d.slice(5)}` : e164;
}

/** datetime-local value for "tomorrow 7 AM IST" as a sensible default. */
function defaultTrialLocal(now: Date): string {
  const ist = new Date(now.getTime() + 330 * 60_000 + 24 * 60 * 60 * 1000);
  return `${ist.toISOString().slice(0, 10)}T07:00`;
}

// ─── Add walk-in lead ───────────────────────────────────────

function AddLeadForm({ trainers, now, onDone }: { trainers: Props["trainers"]; now: Date; onDone: () => void }) {
  const [state, action, pending] = useActionState<LeadFormState, FormData>(createLead, {});
  const [withTrial, setWithTrial] = useState(false);
  const fe = state.fieldErrors ?? {};

  useEffect(() => {
    if (state.ok) onDone();
  }, [state.ok, onDone]);

  return (
    <form action={action} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1 sm:col-span-2">
          <span className="text-xs font-medium text-slate-400">Name *</span>
          <input name="name" required autoFocus className={cn(input, fe.name && "border-rose-500")} placeholder="Full name" />
        </label>
        <label className="space-y-1">
          <span className="text-xs font-medium text-slate-400">Mobile (India) *</span>
          <div className="flex">
            <span className="inline-flex items-center rounded-l-lg border border-r-0 border-slate-700 bg-slate-900 px-2.5 text-sm text-slate-400">+91</span>
            <input
              name="phone"
              required
              inputMode="numeric"
              maxLength={14}
              placeholder="98765 43210"
              className={cn(input, "rounded-l-none", fe.phone && "border-rose-500")}
            />
          </div>
        </label>
        <label className="space-y-1">
          <span className="text-xs font-medium text-slate-400">Source</span>
          <select name="source" defaultValue="WALK_IN" className={input}>
            {LEAD_SOURCES.map((s) => (
              <option key={s} value={s}>
                {LEAD_SOURCE_LABELS[s]}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1">
          <span className="text-xs font-medium text-slate-400">Fitness goal</span>
          <input name="fitnessGoal" list="lead-goals" placeholder="Weight Loss" className={input} />
          <datalist id="lead-goals">
            {FITNESS_GOALS.map((g) => (
              <option key={g} value={g} />
            ))}
          </datalist>
        </label>
        <label className="space-y-1">
          <span className="text-xs font-medium text-slate-400">Monthly budget (₹)</span>
          <input name="budget" type="number" min={0} step={100} placeholder="2000" className={cn(input, fe.budget && "border-rose-500")} />
        </label>
        <label className="space-y-1 sm:col-span-2">
          <span className="text-xs font-medium text-slate-400">Assign trainer</span>
          <select name="assignedTrainerId" defaultValue="" className={input}>
            <option value="">Unassigned</option>
            {trainers.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      <label className="flex items-center gap-2 text-sm text-slate-300">
        <input type="checkbox" checked={withTrial} onChange={(e) => setWithTrial(e.target.checked)} className="h-4 w-4 accent-cyan-500" />
        Book a free trial now
      </label>
      {withTrial && (
        <label className="block space-y-1">
          <span className="text-xs font-medium text-slate-400">Trial date &amp; time (IST)</span>
          <input name="trialDate" type="datetime-local" required defaultValue={defaultTrialLocal(now)} className={cn(input, fe.trialDate && "border-rose-500")} />
        </label>
      )}
      <label className="block space-y-1">
        <span className="text-xs font-medium text-slate-400">Notes</span>
        <textarea name="notes" rows={2} maxLength={1000} className={cn(input, "h-auto py-2")} placeholder="Timing preference, injuries, referred by…" />
      </label>

      {state.error && <p role="alert" className="text-sm text-rose-400">{state.error}</p>}
      <button
        type="submit"
        disabled={pending}
        className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-cyan-500 font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
      >
        {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Plus className="h-4 w-4" aria-hidden="true" />}
        Save lead
      </button>
    </form>
  );
}

// ─── Board ──────────────────────────────────────────────────

export default function LeadsBoard({ leads, trainers, gymName, initialView, nowIso }: Props) {
  const router = useRouter();
  const now = useMemo(() => new Date(nowIso), [nowIso]);
  const [view, setView] = useState<View>(initialView);
  const [query, setQuery] = useState("");
  const [quick, setQuick] = useState<QuickFilter>("all");
  const [sourceFilter, setSourceFilter] = useState<string>("ALL");
  const [adding, setAdding] = useState(false);
  const [pendingMove, setPendingMove] = useState<PendingMove | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState<LeadStatusValue | null>(null);
  const [, startTransition] = useTransition();

  const [optimistic, applyOptimistic] = useOptimistic(
    leads,
    (state: LeadDTO[], patch: { id: string } & Partial<LeadDTO>) => state.map((l) => (l.id === patch.id ? { ...l, ...patch } : l)),
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const digits = q.replace(/\D/g, "");
    return optimistic.filter((l) => {
      if (sourceFilter !== "ALL" && l.source !== sourceFilter) return false;
      if (quick === "trial" && l.status !== "TRIAL_SCHEDULED") return false;
      if (quick === "followup" && !needsFollowUpToday(l, now)) return false;
      if (quick === "won" && l.status !== "WON") return false;
      if (quick === "lost" && l.status !== "LOST") return false;
      if (!q) return true;
      return l.name.toLowerCase().includes(q) || (digits.length >= 3 && l.phone.includes(digits));
    });
  }, [optimistic, query, quick, sourceFilter, now]);

  const followUpCount = useMemo(() => optimistic.filter((l) => needsFollowUpToday(l, now)).length, [optimistic, now]);

  const switchView = (v: View) => {
    setView(v);
    const url = new URL(window.location.href);
    url.searchParams.set("view", v);
    window.history.replaceState(null, "", url);
  };

  const commitMove = (lead: LeadDTO, status: LeadStatusValue, extra: { trialDate?: string; lostReason?: string } = {}) => {
    setError(null);
    startTransition(async () => {
      applyOptimistic({
        id: lead.id,
        status,
        ...(status === "TRIAL_ATTENDED" ? { trialAttended: true } : {}),
        ...(status === "LOST" ? { lostReason: extra.lostReason ?? null } : {}),
      });
      const res = await updateLeadStatus(lead.id, status, extra);
      if (!res.ok) setError(res.error ?? "Could not update the lead.");
      router.refresh();
    });
  };

  /** Stage changes that need extra input open a small prompt first. */
  const requestMove = (lead: LeadDTO, status: LeadStatusValue) => {
    if (status === lead.status) return;
    if (status === "WON") {
      router.push(`/members/new?leadId=${lead.id}`);
      return;
    }
    if (status === "LOST") return setPendingMove({ kind: "lost", lead });
    if (status === "TRIAL_SCHEDULED") return setPendingMove({ kind: "trial", lead });
    commitMove(lead, status);
  };

  const onWhatsApp = (lead: LeadDTO) => {
    startTransition(async () => {
      if (lead.status === "NEW") applyOptimistic({ id: lead.id, status: "CONTACTED" });
      await markLeadContacted(lead.id);
      router.refresh();
    });
  };

  const onDrop = (e: DragEvent<HTMLElement>, status: LeadStatusValue) => {
    e.preventDefault();
    setDragOver(null);
    const id = e.dataTransfer.getData("text/lead-id");
    const lead = optimistic.find((l) => l.id === id);
    if (lead) requestMove(lead, status);
  };

  // ── Lead card (shared by both views' actions) ──
  const renderActions = (lead: LeadDTO, compact = false) => {
    const wa = waMeLink(lead.phone, leadFollowUpText(lead, gymName));
    return (
      <div className={cn("flex flex-wrap items-center gap-1.5", compact && "justify-end")}>
        <span onClickCapture={() => wa && onWhatsApp(lead)}>
          <WhatsAppButton href={wa} label={lead.status === "TRIAL_SCHEDULED" ? "Remind" : "Follow up"} />
        </span>
        {lead.status !== "WON" && lead.status !== "LOST" && (
          <Link prefetch={false}
            href={`/members/new?leadId=${lead.id}`}
            className="inline-flex h-8 items-center gap-1 rounded-md border border-emerald-500/40 px-2.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/10"
          >
            <UserCheck className="h-3.5 w-3.5" aria-hidden="true" /> Convert
          </Link>
        )}
        {lead.status !== "WON" && (
          <select
            aria-label={`Move ${lead.name} to stage`}
            value={lead.status}
            onChange={(e) => requestMove(lead, e.target.value as LeadStatusValue)}
            className="h-8 rounded-md border border-slate-700 bg-slate-950/60 px-1.5 text-xs text-slate-300"
          >
            {LEAD_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s === "WON" ? "Won → convert" : LEAD_STATUS_LABELS[s]}
              </option>
            ))}
          </select>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Toolbar: filters in one row above the content */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-60">
            <Search className="pointer-events-none absolute top-3 left-3 h-4 w-4 text-slate-500" aria-hidden="true" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search name or phone…"
              aria-label="Search leads"
              className={cn(input, "pl-9")}
            />
          </div>
          <select
            aria-label="Filter by lead source"
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value)}
            className="h-10 rounded-lg border border-slate-700 bg-slate-950/60 px-2.5 text-xs text-slate-200 focus:ring-2 focus:ring-cyan-500/40 focus:outline-none"
          >
            <option value="ALL">All Sources</option>
            {LEAD_SOURCES.map((s) => (
              <option key={s} value={s}>
                {LEAD_SOURCE_LABELS[s]}
              </option>
            ))}
          </select>
          <div className="flex gap-1 rounded-lg border border-slate-800 bg-slate-900/50 p-1" role="group" aria-label="Quick filters">
            {(
              [
                ["all", "All"],
                ["followup", `Follow up today (${followUpCount})`],
                ["trial", "Trial scheduled"],
                ["won", "Won"],
                ["lost", "Lost"],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setQuick(k)}
                aria-pressed={quick === k}
                className={cn("rounded-md px-2.5 py-1.5 text-xs font-medium", quick === k ? "bg-slate-800 text-white" : "text-slate-400 hover:text-slate-200")}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex gap-1 rounded-lg border border-slate-800 bg-slate-900/50 p-1" role="group" aria-label="View">
            <button
              type="button"
              onClick={() => switchView("kanban")}
              aria-pressed={view === "kanban"}
              className={cn("inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium", view === "kanban" ? "bg-slate-800 text-white" : "text-slate-400")}
            >
              <Kanban className="h-4 w-4" aria-hidden="true" /> Board
            </button>
            <button
              type="button"
              onClick={() => switchView("table")}
              aria-pressed={view === "table"}
              className={cn("inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium", view === "table" ? "bg-slate-800 text-white" : "text-slate-400")}
            >
              <Table2 className="h-4 w-4" aria-hidden="true" /> Table
            </button>
          </div>
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="inline-flex h-10 shrink-0 items-center gap-2 rounded-lg whitespace-nowrap bg-cyan-500 px-4 text-sm font-semibold text-slate-950 hover:bg-cyan-400"
          >
            <Plus className="h-4 w-4" aria-hidden="true" /> Walk-in lead
          </button>
        </div>
      </div>

      {error && (
        <p role="alert" className="flex items-center justify-between rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">
          {error}
          <button type="button" onClick={() => setError(null)} aria-label="Dismiss">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </p>
      )}

      {view === "kanban" ? (
        <div className="-mx-4 overflow-x-auto px-4 pb-2 md:mx-0 md:px-0">
          <div className="grid min-w-[1200px] grid-cols-6 gap-3">
            {LEAD_STATUSES.map((status) => {
              const items = filtered.filter((l) => l.status === status);
              return (
                <section
                  key={status}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOver(status);
                  }}
                  onDragLeave={() => setDragOver((s) => (s === status ? null : s))}
                  onDrop={(e) => onDrop(e, status)}
                  aria-label={`${LEAD_STATUS_LABELS[status]} column`}
                  className={cn(
                    "flex min-h-[420px] flex-col rounded-xl border border-t-2 border-slate-800 bg-slate-900/40 p-2 transition-colors",
                    LEAD_STATUS_TONE[status],
                    dragOver === status && "border-cyan-500/50 bg-cyan-500/5",
                  )}
                >
                  <header className="flex items-center justify-between px-1.5 pt-1 pb-2">
                    <h3 className="text-xs font-semibold tracking-wider text-slate-300 uppercase">{LEAD_STATUS_LABELS[status]}</h3>
                    <span className="rounded-full bg-slate-800 px-2 py-0.5 text-[11px] text-slate-400 tabular">{items.length}</span>
                  </header>
                  <ul className="flex-1 space-y-2">
                    {items.map((l) => (
                      <li
                        key={l.id}
                        draggable={l.status !== "WON"}
                        onDragStart={(e) => {
                          e.dataTransfer.setData("text/lead-id", l.id);
                          e.dataTransfer.effectAllowed = "move";
                        }}
                        className="cursor-grab space-y-2 rounded-lg border border-slate-800 bg-slate-950/70 p-3 active:cursor-grabbing"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <p className="min-w-0 truncate font-medium text-slate-100">{l.name}</p>
                          {needsFollowUpToday(l, now) && (
                            <BellRing className="h-4 w-4 shrink-0 text-amber-400" aria-label="Follow up today" />
                          )}
                        </div>
                        <p className="flex items-center gap-1 font-mono text-[11px] text-slate-500">
                          <Phone className="h-3 w-3" aria-hidden="true" /> {displayPhone(l.phone)}
                        </p>
                        <div className="flex flex-wrap gap-1 text-[10.5px]">
                          <span className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-300">
                            {LEAD_SOURCE_LABELS[l.source as LeadSourceValue] ?? l.source}
                          </span>
                          {l.fitnessGoal && (
                            <span className="inline-flex items-center gap-0.5 rounded bg-slate-800 px-1.5 py-0.5 text-slate-300">
                              <Target className="h-2.5 w-2.5" aria-hidden="true" /> {l.fitnessGoal}
                            </span>
                          )}
                          {l.budget !== null && <span className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-300">{formatINR(l.budget)}/mo</span>}
                        </div>
                        {l.trialDate && (l.status === "TRIAL_SCHEDULED" || l.status === "TRIAL_ATTENDED") && (
                          <p className="flex items-center gap-1 text-[11px] text-amber-300">
                            <CalendarClock className="h-3 w-3" aria-hidden="true" /> {formatTrialDate(l.trialDate)}
                          </p>
                        )}
                        {l.assignedTrainerName && <p className="text-[11px] text-slate-500">Trainer: {l.assignedTrainerName}</p>}
                        {l.status === "LOST" && l.lostReason && <p className="text-[11px] text-rose-300">Lost: {l.lostReason}</p>}
                        {l.status === "WON" && l.convertedMemberId ? (
                          <Link prefetch={false} href={`/members/${l.convertedMemberId}`} className="text-xs font-medium text-emerald-300 hover:underline">
                            View member →
                          </Link>
                        ) : (
                          renderActions(l)
                        )}
                      </li>
                    ))}
                    {items.length === 0 && <li className="px-2 py-6 text-center text-xs text-slate-600">Drop leads here</li>}
                  </ul>
                </section>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="card-surface overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm whitespace-nowrap">
              <thead className="border-b border-slate-800 bg-slate-900/50 text-xs tracking-wider text-slate-500 uppercase">
                <tr>
                  <th className="px-4 py-3 font-medium">Lead</th>
                  <th className="px-4 py-3 font-medium">Stage</th>
                  <th className="px-4 py-3 font-medium">Source</th>
                  <th className="px-4 py-3 font-medium">Goal</th>
                  <th className="px-4 py-3 font-medium">Trial</th>
                  <th className="px-4 py-3 font-medium">Trainer</th>
                  <th className="px-4 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                      No leads match.
                    </td>
                  </tr>
                )}
                {filtered.map((l) => (
                  <tr key={l.id} className="hover:bg-slate-800/30">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1.5 font-medium text-slate-100">
                        {l.name}
                        {needsFollowUpToday(l, now) && <BellRing className="h-3.5 w-3.5 text-amber-400" aria-label="Follow up today" />}
                      </div>
                      <div className="font-mono text-[11px] text-slate-500">{displayPhone(l.phone)}</div>
                    </td>
                    <td className="px-4 py-3 text-slate-300">{LEAD_STATUS_LABELS[l.status]}</td>
                    <td className="px-4 py-3 text-slate-400">{LEAD_SOURCE_LABELS[l.source as LeadSourceValue] ?? l.source}</td>
                    <td className="px-4 py-3 text-slate-400">{l.fitnessGoal ?? "—"}</td>
                    <td className="px-4 py-3 text-slate-400">{l.trialDate ? formatTrialDate(l.trialDate) : "—"}</td>
                    <td className="px-4 py-3 text-slate-400">{l.assignedTrainerName ?? "—"}</td>
                    <td className="px-4 py-3">
                      {l.status === "WON" && l.convertedMemberId ? (
                        <div className="text-right">
                          <Link prefetch={false} href={`/members/${l.convertedMemberId}`} className="text-xs font-medium text-emerald-300 hover:underline">
                            View member →
                          </Link>
                        </div>
                      ) : (
                        renderActions(l, true)
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {adding && (
        <Modal title="Add walk-in lead" onClose={() => setAdding(false)}>
          <AddLeadForm trainers={trainers} now={now} onDone={() => setAdding(false)} />
        </Modal>
      )}

      {pendingMove?.kind === "trial" && (
        <Modal title={`Schedule trial · ${pendingMove.lead.name}`} onClose={() => setPendingMove(null)}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const v = new FormData(e.currentTarget).get("trialDate");
              if (typeof v === "string" && v) commitMove(pendingMove.lead, "TRIAL_SCHEDULED", { trialDate: v });
              setPendingMove(null);
            }}
            className="space-y-3"
          >
            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-400">Trial date &amp; time (IST)</span>
              <input name="trialDate" type="datetime-local" required defaultValue={defaultTrialLocal(now)} className={input} autoFocus />
            </label>
            <button type="submit" className="h-10 w-full rounded-lg bg-amber-500 font-semibold text-slate-950 hover:bg-amber-400">
              Book trial
            </button>
          </form>
        </Modal>
      )}

      {pendingMove?.kind === "lost" && (
        <Modal title={`Mark as lost · ${pendingMove.lead.name}`} onClose={() => setPendingMove(null)}>
          <div className="grid grid-cols-2 gap-2">
            {LOST_REASONS.map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => {
                  commitMove(pendingMove.lead, "LOST", { lostReason: r });
                  setPendingMove(null);
                }}
                className="h-11 rounded-lg border border-slate-700 text-sm text-slate-200 hover:border-rose-500/50 hover:bg-rose-500/10"
              >
                {r}
              </button>
            ))}
          </div>
        </Modal>
      )}
    </div>
  );
}
