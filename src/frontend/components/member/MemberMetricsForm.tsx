"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { updateMemberMetrics } from "@/backend/actions/task5";

const GOALS = ["FAT_LOSS", "MUSCLE_GAIN", "MAINTENANCE", "STRENGTH", "GENERAL_FITNESS"] as const;
const DIETS = ["VEG", "NON_VEG", "EGGETARIAN", "VEGAN"] as const;

/**
 * Body metrics editor. Sends every field the action writes (goal and diet included, pre-filled),
 * so saving height or weight never wipes a goal a trainer set, and shows the action's error.
 */
export default function MemberMetricsForm({ memberId, heightCm, weightKg, fitnessGoal, dietPreference }: {
  memberId: string;
  heightCm: number | null;
  weightKg: number | null;
  fitnessGoal: string | null;
  dietPreference: string | null;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  return (
    <form
      action={(fd) => start(async () => {
        const res = await updateMemberMetrics(memberId, {
          heightCm: fd.get("heightCm") ? Number(fd.get("heightCm")) : null,
          weightKg: fd.get("weightKg") ? Number(fd.get("weightKg")) : null,
          fitnessGoal: String(fd.get("fitnessGoal") || ""),
          dietPreference: String(fd.get("dietPreference") || ""),
        });
        if (!res.ok) { setMessage({ ok: false, text: res.error }); return; }
        setMessage({ ok: true, text: "Metrics saved." });
        router.refresh();
      })}
      className="mt-3 space-y-2"
    >
      <input aria-label="Height in centimeters" name="heightCm" type="number" min="50" max="260" step="0.1" defaultValue={heightCm ?? ""} placeholder="Height (cm)" className="h-9 w-full rounded border border-border bg-background px-2" />
      <input aria-label="Weight in kilograms" name="weightKg" type="number" min="20" max="350" step="0.1" defaultValue={weightKg ?? ""} placeholder="Weight (kg)" className="h-9 w-full rounded border border-border bg-background px-2" />
      <select aria-label="Fitness goal" name="fitnessGoal" defaultValue={fitnessGoal ?? ""} className="h-9 w-full rounded border border-border bg-background px-2">
        <option value="">Goal not set</option>
        {GOALS.map((g) => <option key={g} value={g}>{g.replaceAll("_", " ")}</option>)}
      </select>
      <select aria-label="Diet preference" name="dietPreference" defaultValue={dietPreference ?? ""} className="h-9 w-full rounded border border-border bg-background px-2">
        <option value="">Diet not set</option>
        {DIETS.map((d) => <option key={d} value={d}>{d.replaceAll("_", " ")}</option>)}
      </select>
      <button disabled={pending} className="rounded bg-brand-500 px-3 py-2 text-xs text-white disabled:opacity-50">{pending ? "Saving…" : "Save metrics"}</button>
      {message && <p role={message.ok ? "status" : "alert"} className={message.ok ? "text-xs text-emerald-400" : "text-xs text-rose-400"}>{message.text}</p>}
    </form>
  );
}
