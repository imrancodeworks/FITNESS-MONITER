"use client";
import { actionErrorMessage } from "@/shared/action-error";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { grantAmenityCredits, redeemAmenityCredit } from "@/backend/actions/task5";

type Balance = { id: string; amenityType: string; remainingCredits: number; expiresAt: Date | null };
const TYPES = ["STEAM", "SAUNA", "ICE_BATH", "INBODY"];

export default function AmenityCreditsPanel({ memberId, balances, manager }: { memberId: string; balances: Balance[]; manager: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  function run(action: () => Promise<{ ok: boolean; error?: string }>, success: string) {
    setMessage(null);
    start(async () => {
      try {
        const res = await action();
        if (!res.ok) {
          setMessage({ ok: false, text: res.error || "That did not go through. Try again." });
          return;
        }
        setMessage({ ok: true, text: success });
        router.refresh();
      } catch (err) {
        setMessage({ ok: false, text: actionErrorMessage(err, "That did not go through. Try again.") });
      }
    });
  }

  function grant(type: string) {
    const raw = window.prompt(`Credits to grant for ${type.replaceAll("_", " ")}?`);
    if (raw === null) return;
    const count = Number(raw);
    if (!Number.isInteger(count) || count < 1 || count > 100) { setMessage({ ok: false, text: "Enter a whole number of credits between 1 and 100." }); return; }
    run(() => grantAmenityCredits({ memberId, amenityType: type, credits: count, expiresAt: new Date(Date.now() + 31 * 86_400_000).toISOString() }), `${count} ${type.replaceAll("_", " ")} credit(s) granted.`);
  }

  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-5">
      <h3 className="font-semibold">Amenity credits</h3>
      {message && <p role={message.ok ? "status" : "alert"} className={`text-xs ${message.ok ? "text-emerald-400" : "text-rose-400"}`}>{message.text}</p>}
      {TYPES.map((type) => {
        const balance = balances.find((b) => b.amenityType === type);
        return (
          <div key={type} className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
            <span className="text-sm">
              {type.replaceAll("_", " ")}: {balance?.remainingCredits ?? 0} credits
              {balance?.expiresAt && ` · expires ${new Date(balance.expiresAt).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}`}
            </span>
            <span className="flex gap-2">
              {balance && balance.remainingCredits > 0 && (
                <button type="button" disabled={pending} onClick={() => run(() => redeemAmenityCredit({ memberId, amenityType: type }), `1 ${type.replaceAll("_", " ")} credit redeemed.`)} className="rounded bg-cyan-700 px-3 py-1.5 text-xs disabled:opacity-50">Redeem 1</button>
              )}
              {manager && <button type="button" disabled={pending} onClick={() => grant(type)} className="rounded border border-border px-3 py-1.5 text-xs disabled:opacity-50">Grant monthly</button>}
            </span>
          </div>
        );
      })}
    </section>
  );
}
