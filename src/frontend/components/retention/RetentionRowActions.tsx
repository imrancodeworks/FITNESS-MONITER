"use client";

import { useState } from "react";
import { MessageSquare, PhoneCall, CheckCircle } from "lucide-react";
import RetentionFollowUpModal from "./RetentionFollowUpModal";

interface RetentionRowActionsProps {
  memberId: string;
  memberName: string;
  type: "ABSENCE" | "WINBACK_30" | "WINBACK_60" | "WINBACK_90";
  waLinks: {
    en?: string | null;
    ta?: string | null;
    tanglish?: string | null;
    winback?: string | null;
  };
}

export default function RetentionRowActions({
  memberId,
  memberName,
  type,
  waLinks,
}: RetentionRowActionsProps) {
  const [modalOpen, setModalOpen] = useState(false);
  const [dropdownOpen, setDropdownOpen] = useState(false);

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {type === "ABSENCE" ? (
        <div className="relative inline-block text-left">
          <div className="flex items-center rounded-md border border-emerald-600/30 bg-emerald-950/20 text-emerald-400">
            {waLinks.en ? (
              <a
                href={waLinks.en}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1 px-2.5 py-1 text-xs font-semibold hover:bg-emerald-900/40 rounded-l-md transition-colors"
                title="Send prefilled WhatsApp in English"
              >
                <MessageSquare className="h-3 w-3" />
                <span>WA (EN)</span>
              </a>
            ) : (
              <span className="px-2 py-1 text-xs text-muted-foreground">WA</span>
            )}

            <button
              type="button"
              onClick={() => setDropdownOpen(!dropdownOpen)}
              className="border-l border-emerald-600/30 px-1.5 py-1 text-xs hover:bg-emerald-900/40 rounded-r-md transition-colors"
              title="More language templates (Tamil / Tanglish)"
              aria-label="More language templates"
            >
              ▾
            </button>
          </div>

          {dropdownOpen && (
            <>
              <div
                className="fixed inset-0 z-40"
                onClick={() => setDropdownOpen(false)}
              />
              <div className="absolute left-0 mt-1 z-50 w-36 rounded-md border border-slate-700 bg-slate-900 py-1 shadow-lg">
                {waLinks.ta && (
                  <a
                    href={waLinks.ta}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setDropdownOpen(false)}
                    className="block px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
                  >
                    தமிழ் (Tamil)
                  </a>
                )}
                {waLinks.tanglish && (
                  <a
                    href={waLinks.tanglish}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setDropdownOpen(false)}
                    className="block px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
                  >
                    Tanglish
                  </a>
                )}
                {waLinks.en && (
                  <a
                    href={waLinks.en}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setDropdownOpen(false)}
                    className="block px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
                  >
                    English
                  </a>
                )}
              </div>
            </>
          )}
        </div>
      ) : (
        /* WINBACK */
        waLinks.winback ? (
          <a
            href={waLinks.winback}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1 rounded-md border border-emerald-600/30 bg-emerald-950/20 px-2.5 py-1 text-xs font-semibold text-emerald-400 hover:bg-emerald-900/40 transition-colors"
            title="Send win-back offer via WhatsApp"
          >
            <MessageSquare className="h-3 w-3" />
            <span>WA Offer</span>
          </a>
        ) : (
          <span className="rounded-md border border-slate-700 px-2 py-1 text-xs text-slate-500">
            No Phone
          </span>
        )
      )}

      {/* Log Follow-up button */}
      <button
        type="button"
        onClick={() => setModalOpen(true)}
        className="flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800/60 px-2.5 py-1 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white transition-colors"
        title="Log staff contact notes & outcome"
      >
        <PhoneCall className="h-3 w-3" />
        <span>Log</span>
      </button>

      <RetentionFollowUpModal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        member={{
          id: memberId,
          name: memberName,
          defaultType: type,
        }}
      />
    </div>
  );
}
