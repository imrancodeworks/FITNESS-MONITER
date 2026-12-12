"use client";

import { useTransition } from "react";
import { Star, MessageSquare, Check, ExternalLink } from "lucide-react";
import WhatsAppButton from "@/frontend/components/WhatsAppButton";
import { markGoogleReviewAskedAction } from "@/backend/actions/retention";
import type { GoogleReviewMemberRow } from "@/backend/retention";
import { buildGoogleReviewWhatsAppLink } from "@/shared/google-review-link";
import { formatMemberPhone } from "@/shared/phone-mask-format";

interface GoogleReviewTableProps {
  rows: GoogleReviewMemberRow[];
  totalCount: number;
  gymName: string;
  googleReviewUrl: string | null;
  isMasked: boolean;
}

export default function GoogleReviewTable({
  rows,
  totalCount,
  gymName,
  googleReviewUrl,
  isMasked,
}: GoogleReviewTableProps) {
  const [isPending, startTransition] = useTransition();

  const handleMarkAsked = (memberDbId: string) => {
    startTransition(async () => {
      await markGoogleReviewAskedAction(memberDbId);
    });
  };

  return (
    <div className="space-y-4">
      {/* Banner / URL Status */}
      <div className="card-surface p-4 rounded-xl border border-amber-500/30 bg-amber-500/5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-full bg-amber-500/20 text-amber-400 flex items-center justify-center shrink-0">
            <Star className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-white">Google Review Booster (30+ Days Active)</h3>
            <p className="text-xs text-slate-400">
              Members who have trained for 30+ days or renewed their memberships are happiest and most likely to leave a 5-star review.
            </p>
          </div>
        </div>
        {googleReviewUrl ? (
          <a
            href={googleReviewUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-300 text-xs font-semibold hover:bg-amber-500/20 transition-colors shrink-0"
          >
            <ExternalLink className="h-3.5 w-3.5" /> Test Review Link
          </a>
        ) : (
          <span className="text-xs text-rose-400 border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 rounded-lg shrink-0">
            Google Review URL not configured in Settings
          </span>
        )}
      </div>

      {/* Table */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-950/80 text-slate-400 uppercase tracking-wider text-[11px] border-b border-slate-800">
              <tr>
                <th className="px-4 py-3">Member</th>
                <th className="px-4 py-3">Mobile</th>
                <th className="px-4 py-3">Active Plan</th>
                <th className="px-4 py-3">Days Active</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                    No members currently pending Google Review outreach. All qualified members have been asked!
                  </td>
                </tr>
              ) : (
                rows.map((row) => {
                  const displayPhone = formatMemberPhone(row.phoneNumber, isMasked);
                  const waHref =
                    googleReviewUrl && !isMasked
                      ? buildGoogleReviewWhatsAppLink(
                          row.phoneNumber,
                          row.fullName,
                          gymName,
                          googleReviewUrl
                        )
                      : null;

                  return (
                    <tr key={row.memberDbId} className="hover:bg-slate-800/30 transition-colors">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-white">{row.fullName}</div>
                        <div className="text-[11px] text-slate-400 font-mono">{row.memberId}</div>
                      </td>
                      <td className="px-4 py-3 font-mono text-slate-300">{displayPhone}</td>
                      <td className="px-4 py-3 text-slate-300">
                        {row.planName}
                        {row.renewalCount > 0 && (
                          <span className="ml-1.5 px-1.5 py-0.5 rounded text-[10px] bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                            Renewed ({row.renewalCount})
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 font-semibold text-slate-200">
                        {row.daysActive} days
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-2">
                          <WhatsAppButton
                            href={waHref}
                            label="Ask Review"
                            size="sm"
                          />
                          <button
                            type="button"
                            disabled={isPending}
                            onClick={() => handleMarkAsked(row.memberDbId)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-700 bg-slate-800 text-slate-300 text-xs font-semibold hover:bg-slate-700 hover:text-white transition-colors disabled:opacity-50"
                          >
                            <Check className="h-3.5 w-3.5 text-emerald-400" /> Mark Asked
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
