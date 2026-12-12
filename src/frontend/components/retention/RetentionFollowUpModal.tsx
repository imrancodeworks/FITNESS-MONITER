"use client";

import { useActionState, useEffect } from "react";
import Modal from "@/frontend/components/ui/Modal";
import { SubmitButton } from "@/frontend/components/SubmitButton";
import { logRetentionFollowUpAction, type LogFollowUpState } from "@/backend/actions/retention";

interface RetentionFollowUpModalProps {
  isOpen: boolean;
  onClose: () => void;
  member: {
    id: string;
    name: string;
    defaultType: "ABSENCE" | "WINBACK_30" | "WINBACK_60" | "WINBACK_90";
  } | null;
}

const OUTCOMES = [
  { value: "PROMISED_TO_RETURN", label: "Promised to Return" },
  { value: "RENEWED", label: "Renewed Membership" },
  { value: "CALL_BACK_LATER", label: "Call Back Later / Follow Up Later" },
  { value: "NO_ANSWER", label: "No Answer / Unreachable" },
  { value: "NOT_INTERESTED", label: "Not Interested / Discontinued" },
];

const CHANNELS = [
  { value: "WHATSAPP", label: "WhatsApp Message" },
  { value: "PHONE_CALL", label: "Phone Call" },
  { value: "IN_PERSON", label: "In-Person Conversation" },
];

export default function RetentionFollowUpModal({
  isOpen,
  onClose,
  member,
}: RetentionFollowUpModalProps) {
  const [state, formAction] = useActionState<LogFollowUpState, FormData>(
    logRetentionFollowUpAction,
    {}
  );

  useEffect(() => {
    if (state.success) {
      onClose();
    }
  }, [state.success, onClose]);

  if (!isOpen || !member) return null;

  return (
    <Modal title={`Log Follow-Up: ${member.name}`} onClose={onClose}>
      <form action={formAction} className="space-y-4">
        <input type="hidden" name="memberId" value={member.id} />
        <input type="hidden" name="type" value={member.defaultType} />

        {state.error && (
          <div className="rounded-md bg-rose-500/10 p-3 text-xs text-rose-400 border border-rose-500/20">
            {state.error}
          </div>
        )}

        <div>
          <label htmlFor="channel" className="block text-xs font-medium text-slate-300 mb-1">
            Communication Channel
          </label>
          <select
            id="channel"
            name="channel"
            defaultValue="WHATSAPP"
            className="w-full rounded-md border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-foreground focus:border-brand-500 focus:outline-none"
          >
            {CHANNELS.map((ch) => (
              <option key={ch.value} value={ch.value}>
                {ch.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="outcome" className="block text-xs font-medium text-slate-300 mb-1">
            Outcome / Member Response
          </label>
          <select
            id="outcome"
            name="outcome"
            defaultValue="PROMISED_TO_RETURN"
            className="w-full rounded-md border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-foreground focus:border-brand-500 focus:outline-none"
          >
            {OUTCOMES.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="notes" className="block text-xs font-medium text-slate-300 mb-1">
            Staff Notes (Optional)
          </label>
          <textarea
            id="notes"
            name="notes"
            rows={3}
            maxLength={500}
            placeholder="e.g. Out of town until Friday, will resume gym Monday morning."
            className="w-full rounded-md border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:border-brand-500 focus:outline-none"
          />
          <p className="mt-1 text-[11px] text-muted-foreground">
            Notes will appear as a follow-up badge to prevent colleagues from double-messaging.
          </p>
        </div>

        <div className="flex items-center justify-end gap-3 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800 transition-colors"
          >
            Cancel
          </button>
          <div className="w-36">
            <SubmitButton>Save Follow-Up</SubmitButton>
          </div>
        </div>
      </form>
    </Modal>
  );
}
