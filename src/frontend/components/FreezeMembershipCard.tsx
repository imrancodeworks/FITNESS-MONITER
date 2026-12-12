"use client";

import { useState, useTransition } from "react";
import { formatIst, istAddDays, istDateKey, istTodayKey } from "@/shared/ist-date";
import { PauseCircle, PlayCircle, AlertCircle, Calendar } from "lucide-react";
import { freezeMembershipAction, unfreezeMembershipAction } from "@/backend/actions/freeze";

interface FreezeRecord {
  id: string;
  startDate: string | Date;
  endDate: string | Date;
  days: number;
  reason: string | null;
  status: string;
}

interface FreezeMembershipCardProps {
  membershipId: string;
  memberId: string;
  membershipEndDate: string | Date;
  activeFreeze: FreezeRecord | null;
  canManage: boolean;
}

export default function FreezeMembershipCard({
  membershipId,
  memberId,
  membershipEndDate,
  activeFreeze,
  canManage,
}: FreezeMembershipCardProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Default dates: today to 7 days later, on the IST calendar (toISOString() is UTC, which is
  // still "yesterday" between midnight and 05:30 IST, and the server refuses retroactive freezes).
  const todayStr = istTodayKey();
  const nextWeekStr = istDateKey(istAddDays(new Date(), 7));

  const [startDate, setStartDate] = useState(todayStr);
  const [endDate, setEndDate] = useState(nextWeekStr);
  const [reason, setReason] = useState("");

  const handleFreeze = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    const formData = new FormData();
    formData.set("membershipId", membershipId);
    formData.set("memberId", memberId);
    formData.set("startDate", startDate);
    formData.set("endDate", endDate);
    formData.set("reason", reason);
    formData.set("idempotencyKey", `freeze_${membershipId}_${startDate}_${Date.now()}`);

    startTransition(async () => {
      const res = await freezeMembershipAction(null, formData);
      if (res.error) {
        setError(res.error);
      } else {
        setSuccess(`Membership paused successfully for ${res.freezeDays} days!`);
        setIsOpen(false);
      }
    });
  };

  const handleUnfreeze = () => {
    if (!activeFreeze) return;
    if (!confirm("Are you sure you want to unfreeze this membership early? Any unused freeze days will be deducted from the extension.")) {
      return;
    }
    setError(null);
    setSuccess(null);

    const formData = new FormData();
    formData.set("freezeId", activeFreeze.id);
    formData.set("memberId", memberId);

    startTransition(async () => {
      const res = await unfreezeMembershipAction(null, formData);
      if (res.error) {
        setError(res.error);
      } else {
        setSuccess("Membership unfrozen successfully.");
      }
    });
  };

  return (
    <div className="mt-4 rounded-lg border border-slate-700/60 bg-slate-900/40 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <PauseCircle className="h-5 w-5 text-amber-400" aria-hidden="true" />
          <div>
            <h4 className="text-sm font-semibold text-slate-100">Membership Pause / Freeze</h4>
            {activeFreeze ? (
              <p className="text-xs text-amber-300">
                Currently paused: {formatIst(activeFreeze.startDate, "dd MMM")} – {formatIst(activeFreeze.endDate, "dd MMM yyyy")} ({activeFreeze.days} days)
                {activeFreeze.reason && ` · "${activeFreeze.reason}"`}
              </p>
            ) : (
              <p className="text-xs text-slate-400">
                Extend membership validity by pausing access for a temporary period.
              </p>
            )}
          </div>
        </div>

        {canManage && (
          <div>
            {activeFreeze ? (
              <button
                type="button"
                onClick={handleUnfreeze}
                disabled={isPending}
                className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-emerald-500 disabled:opacity-50"
              >
                <PlayCircle className="h-3.5 w-3.5" />
                {isPending ? "Unfreezing..." : "Resume / Unfreeze Early"}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setIsOpen(!isOpen)}
                className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-semibold text-amber-300 hover:bg-amber-500/20"
              >
                <PauseCircle className="h-3.5 w-3.5" />
                {isOpen ? "Cancel" : "Pause Membership"}
              </button>
            )}
          </div>
        )}
      </div>

      {error && (
        <div className="mt-3 flex items-center gap-2 rounded-md bg-rose-500/15 p-2 text-xs text-rose-300">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {success && (
        <div className="mt-3 flex items-center gap-2 rounded-md bg-emerald-500/15 p-2 text-xs text-emerald-300">
          <Calendar className="h-4 w-4 shrink-0" />
          <span>{success}</span>
        </div>
      )}

      {isOpen && !activeFreeze && (
        <form onSubmit={handleFreeze} className="mt-4 border-t border-slate-800 pt-3 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="freeze-start" className="block text-xs font-medium text-slate-300">
                Pause Start Date (IST)
              </label>
              <input
                id="freeze-start"
                type="date"
                min={todayStr}
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                required
                className="mt-1 block w-full rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-white shadow-sm focus:border-amber-500 focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="freeze-end" className="block text-xs font-medium text-slate-300">
                Pause End Date (IST)
              </label>
              <input
                id="freeze-end"
                type="date"
                min={startDate || todayStr}
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                required
                className="mt-1 block w-full rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-white shadow-sm focus:border-amber-500 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label htmlFor="freeze-reason" className="block text-xs font-medium text-slate-300">
              Reason (Optional)
            </label>
            <input
              id="freeze-reason"
              type="text"
              placeholder="e.g., Medical leave, traveling, exam"
              maxLength={250}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="mt-1 block w-full rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-white shadow-sm focus:border-amber-500 focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              className="rounded-md px-3 py-1.5 text-xs text-slate-400 hover:text-white"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isPending}
              className="rounded-md bg-amber-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-amber-500 disabled:opacity-50"
            >
              {isPending ? "Processing..." : "Confirm Freeze"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
