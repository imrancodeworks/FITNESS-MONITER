"use client";

import { useActionState, useState, useTransition } from "react";
import { ArrowLeft, Building2, Loader2, MessageCircle, Smartphone } from "lucide-react";
import { pickMemberAccount, requestMemberOtp, verifyMemberOtp, type MemberLoginState } from "@/backend/actions/member-app";

const input =
  "h-14 w-full rounded-xl border border-slate-700 bg-slate-950/60 px-4 text-lg text-white focus:ring-2 focus:ring-cyan-500/40 focus:outline-none";

function LoginFlow({ expired, onRestart }: { expired: boolean; onRestart: () => void }) {
  const [sent, requestAction, requesting] = useActionState<MemberLoginState, FormData>(requestMemberOtp, { step: "phone" });
  const [checked, verifyAction, verifying] = useActionState<MemberLoginState, FormData>(verifyMemberOtp, { step: "code" });
  const [picking, startPick] = useTransition();

  // Account picker (one phone, several gyms)
  if (checked.step === "pick" && checked.choices) {
    return (
      <div className="card-surface space-y-3 p-6">
        <p className="text-sm text-slate-300">This number has memberships at more than one gym. Choose one:</p>
        {checked.choices.map((c) => (
          <button
            key={c.token}
            type="button"
            disabled={picking}
            onClick={() => startPick(() => pickMemberAccount(c.token))}
            className="flex w-full items-center gap-3 rounded-xl border border-slate-700 p-4 text-left hover:border-cyan-500/50 hover:bg-slate-900 disabled:opacity-50"
          >
            <Building2 className="h-5 w-5 shrink-0 text-cyan-400" aria-hidden="true" />
            <span className="min-w-0">
              <span className="block font-semibold text-white">{c.label}</span>
              <span className="block truncate text-xs text-slate-400">{c.sub}</span>
            </span>
          </button>
        ))}
      </div>
    );
  }

  // Step 2: code
  if (sent.step === "code" && sent.phone && checked.step !== "phone") {
    const phone = sent.phone;
    return (
      <form action={verifyAction} className="card-surface space-y-4 p-6">
        <input type="hidden" name="phone" value={phone} />
        <p className="flex items-start gap-2 text-sm text-slate-300">
          <MessageCircle className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
          {sent.info ?? "Enter the code sent to your WhatsApp."}
        </p>
        <label className="block space-y-2">
          <span className="text-sm font-medium text-slate-300">
            6-digit code for +91 {phone.slice(0, 5)} {phone.slice(5)}
          </span>
          <input
            name="code"
            required
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]{6}"
            maxLength={6}
            autoFocus
            placeholder="••••••"
            className={`${input} text-center font-mono tracking-[0.5em]`}
          />
        </label>
        {(checked.error || sent.error) && (
          <p role="alert" className="text-sm text-rose-400">
            {checked.error ?? sent.error}
          </p>
        )}
        <button
          type="submit"
          disabled={verifying}
          className="inline-flex h-14 w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 text-lg font-bold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
        >
          {verifying && <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />} Verify &amp; open pass
        </button>
        <button type="button" onClick={onRestart} className="inline-flex w-full items-center justify-center gap-1 text-sm text-slate-400 hover:text-slate-200">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Use a different number
        </button>
      </form>
    );
  }

  // Step 1: phone
  const phoneError = checked.step === "phone" ? checked.error : sent.error;
  return (
    <form action={requestAction} className="card-surface space-y-4 p-6">
      {expired && (
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-300">
          That sign-in link has expired. Sign in with your mobile number.
        </p>
      )}
      <label className="block space-y-2">
        <span className="text-sm font-medium text-slate-300">Mobile number registered with your gym</span>
        <div className="flex">
          <span className="inline-flex items-center rounded-l-xl border border-r-0 border-slate-700 bg-slate-900 px-3 text-slate-400">+91</span>
          <input name="phone" required inputMode="numeric" autoComplete="tel-national" placeholder="98765 43210" className={`${input} rounded-l-none`} />
        </div>
      </label>
      {phoneError && (
        <p role="alert" className="text-sm text-rose-400">
          {phoneError}
        </p>
      )}
      <button
        type="submit"
        disabled={requesting}
        className="inline-flex h-14 w-full items-center justify-center gap-2 rounded-xl bg-cyan-500 text-lg font-bold text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
      >
        {requesting ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> : <Smartphone className="h-5 w-5" aria-hidden="true" />}
        Get code on WhatsApp
      </button>
    </form>
  );
}

/** Phone → WhatsApp OTP → (account pick) → member pass. Restarting remounts the flow. */
export default function MemberLoginForm({ expired }: { expired: boolean }) {
  const [attempt, setAttempt] = useState(0);
  return <LoginFlow key={attempt} expired={expired && attempt === 0} onRestart={() => setAttempt((a) => a + 1)} />;
}
