"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { assignMemberSlot, createGymSlot } from "@/backend/actions/task5";

type Message = { ok: boolean; text: string } | null;

function Note({ message }: { message: Message }) {
  if (!message) return null;
  return <p role={message.ok ? "status" : "alert"} className={message.ok ? "w-full text-xs text-emerald-400" : "w-full text-xs text-rose-400"}>{message.text}</p>;
}

/** New one-hour slot. Shows the action's refusal (e.g. "exactly one hour") instead of failing silently. */
export function CreateSlotForm() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<Message>(null);
  return (
    <form
      action={(fd) => start(async () => {
        const res = await createGymSlot({
          name: String(fd.get("name")),
          startMinuteIst: Number(fd.get("start")),
          endMinuteIst: Number(fd.get("end")),
          maxCapacity: Number(fd.get("capacity")),
          ladiesOnly: fd.get("ladiesOnly") === "on",
        });
        if (!res.ok) { setMessage({ ok: false, text: res.error }); return; }
        setMessage({ ok: true, text: "Slot added." });
        router.refresh();
      })}
      className="flex flex-wrap gap-2 rounded-xl border border-border p-4"
    >
      <input name="name" required placeholder="Slot name" className="rounded border border-border bg-background p-2" />
      <input name="start" type="number" min="0" max="1439" required placeholder="Start minute IST" className="w-36 rounded border border-border bg-background p-2" />
      <input name="end" type="number" min="0" max="1439" required placeholder="End minute IST" className="w-36 rounded border border-border bg-background p-2" />
      <input name="capacity" type="number" min="1" max="500" required placeholder="Capacity" className="w-28 rounded border border-border bg-background p-2" />
      <label className="flex items-center gap-2"><input type="checkbox" name="ladiesOnly" />Ladies only</label>
      <button disabled={pending} className="rounded bg-brand-500 px-3 text-white disabled:opacity-50">Add slot</button>
      <Note message={message} />
    </form>
  );
}

/** One member's slot assignment. A full slot or a refused change is shown, not swallowed. */
export function AssignSlotForm({ memberId, label, assignedSlotId, slots }: {
  memberId: string;
  label: string;
  assignedSlotId: string | null;
  slots: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<Message>(null);
  return (
    <form
      action={(fd) => start(async () => {
        const res = await assignMemberSlot(memberId, String(fd.get("slotId") || "") || null);
        if (!res.ok) { setMessage({ ok: false, text: res.error }); return; }
        setMessage({ ok: true, text: "Saved." });
        router.refresh();
      })}
      className="flex flex-wrap items-center justify-between gap-2 rounded border border-border p-3 text-sm"
    >
      <span>{label}</span>
      <select name="slotId" defaultValue={assignedSlotId ?? ""} className="rounded border border-border bg-background p-2">
        <option value="">No slot</option>
        {slots.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select>
      <button disabled={pending} className="rounded border border-border px-3 py-2 disabled:opacity-50">Assign</button>
      <Note message={message} />
    </form>
  );
}
