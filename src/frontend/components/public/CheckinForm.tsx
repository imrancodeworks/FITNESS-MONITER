"use client";

import { useState } from "react";
import { CheckCircle2, Fingerprint, Loader2, LogOut, ShieldAlert } from "lucide-react";
import { cn } from "@/shared/utils";
import { startAuthentication, browserSupportsWebAuthn } from "@simplewebauthn/browser";

interface ScanResponse {
  ok: boolean;
  error?: string;
  outcome?: "ALLOWED_IN" | "CHECKED_OUT" | "DENIED" | "DUPLICATE" | "IGNORED";
  firstName?: string;
  allowed?: boolean;
  reason?: string | null;
  planName?: string | null;
  daysLeft?: number | null;
}

function readSaved(key: string): string {
  if (typeof window === "undefined") return "";
  try {
    return window.localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

function headline(r: ScanResponse): string {
  switch (r.outcome) {
    case "DENIED":
      return `Sorry, ${r.firstName}`;
    case "CHECKED_OUT":
      return `See you soon, ${r.firstName}!`;
    case "DUPLICATE":
      return `You're already checked in, ${r.firstName}`;
    default:
      return `Welcome, ${r.firstName}!`;
  }
}

function detail(r: ScanResponse): string {
  if (r.outcome === "DENIED") return `Entry not allowed: ${r.reason ?? "membership issue"}. Please see the front desk.`;
  if (r.outcome === "CHECKED_OUT") return "You've been checked out. Great workout!";
  if (r.planName) {
    const days = typeof r.daysLeft === "number" ? ` · ${r.daysLeft <= 0 ? "ends today" : `${r.daysLeft} days left`}` : "";
    return `${r.planName}${days}`;
  }
  return "Have a great workout!";
}

export default function CheckinForm({
  session,
  gymId,
  signedInAs = null,
  hasFingerprintFeature = false,
}: {
  session: string;
  gymId: string;
  signedInAs?: string | null;
  hasFingerprintFeature?: boolean;
}) {
  const storageKey = `checkin-id:${gymId}`;
  // Prefill from this phone's last check-in (stored only on the member's own device).
  const [identifier, setIdentifier] = useState(() => readSaved(storageKey));
  const [remember, setRemember] = useState(true);
  const [pending, setPending] = useState(false);
  const [fingerprintPending, setFingerprintPending] = useState(false);
  const [result, setResult] = useState<ScanResponse | null>(null);

  const handleFingerprintCheckIn = async () => {
    if (!browserSupportsWebAuthn()) {
      setResult({ ok: false, error: "Biometric sensor / WebAuthn is not supported on this browser or device." });
      return;
    }
    setFingerprintPending(true);
    setResult(null);
    try {
      // 1. Fetch authentication options
      const optRes = await fetch("/api/webauthn/auth/options", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ gymId }),
      });
      const optData = await optRes.json();
      if (!optRes.ok || !optData.options) {
        throw new Error(optData.error || "Failed to initialize fingerprint check-in.");
      }

      // 2. Prompt user for platform fingerprint / Touch ID / Face ID
      const asseResp = await startAuthentication({ optionsJSON: optData.options });

      // 3. Verify assertion on server
      const vfyRes = await fetch("/api/webauthn/auth/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          gymId,
          challenge: optData.challenge,
          response: asseResp,
        }),
      });
      const vfyData = await vfyRes.json();
      if (!vfyRes.ok || !vfyData.success) {
        throw new Error(vfyData.error || "Biometric check-in failed.");
      }

      setResult({
        ok: true,
        allowed: vfyData.allowed,
        outcome: vfyData.allowed ? "ALLOWED_IN" : "DENIED",
        firstName: vfyData.memberName?.split(/\s+/)[0] ?? vfyData.memberName,
        reason: vfyData.reason,
        daysLeft: vfyData.daysLeft,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Fingerprint verification cancelled or failed.";
      setResult({ ok: false, error: msg });
    } finally {
      setFingerprintPending(false);
    }
  };

  const send = async (body: Record<string, unknown>) => {
    if (pending) return;
    setPending(true);
    setResult(null);
    try {
      const res = await fetch("/api/kiosk/scan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session, ...body }),
      });
      const data = (await res.json()) as ScanResponse;
      setResult(data);
      if (data.ok && !body.asMember) {
        try {
          if (remember) window.localStorage.setItem(storageKey, identifier.trim());
          else window.localStorage.removeItem(storageKey);
        } catch {
          // storage unavailable (private mode)
        }
      }
    } catch {
      setResult({ ok: false, error: "Network error. Please try again." });
    } finally {
      setPending(false);
    }
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    void send({ identifier });
  };

  if (result?.ok) {
    const denied = result.outcome === "DENIED";
    const Icon = denied ? ShieldAlert : result.outcome === "CHECKED_OUT" ? LogOut : CheckCircle2;
    return (
      <div className={cn("card-surface p-8 text-center", denied ? "border-rose-500/40" : "border-emerald-500/40")}>
        <Icon
          className={cn("mx-auto h-16 w-16", denied ? "text-rose-400" : result.outcome === "CHECKED_OUT" ? "text-cyan-400" : "text-emerald-400")}
          aria-hidden="true"
        />
        <h2 className="mt-4 text-2xl font-bold text-white">{headline(result)}</h2>
        <p className="mt-2 text-slate-400">{detail(result)}</p>
      </div>
    );
  }

  if (signedInAs && !result) {
    return (
      <div className="card-surface space-y-4 p-6 text-center">
        <p className="text-sm text-slate-400">Signed in to Member Pass</p>
        <button
          type="button"
          disabled={pending}
          onClick={() => void send({ asMember: true })}
          className="inline-flex h-16 w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 text-xl font-bold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
        >
          {pending && <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />}
          Check in as {signedInAs}
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="card-surface space-y-4 p-6">
      <label className="block space-y-2">
        <span className="text-sm font-medium text-slate-300">Member ID or mobile number</span>
        <input
          value={identifier}
          onChange={(e) => setIdentifier(e.target.value)}
          required
          minLength={2}
          maxLength={40}
          autoComplete="tel"
          placeholder="e.g. A1-017 or 98765 43210"
          suppressHydrationWarning
          className="h-14 w-full rounded-xl border border-slate-700 bg-slate-950/60 px-4 text-lg text-white focus:ring-2 focus:ring-cyan-500/40 focus:outline-none"
        />
      </label>
      <label className="flex items-center gap-2 text-sm text-slate-400">
        <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="h-4 w-4 accent-cyan-500" />
        Remember on this phone
      </label>
      {result && !result.ok && (
        <p role="alert" className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-300">
          {result.error}
        </p>
      )}
      <button
        type="submit"
        disabled={pending}
        className="inline-flex h-14 w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 text-lg font-bold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
      >
        {pending && <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />}
        Check in
      </button>

      {hasFingerprintFeature && (
        <div className="pt-1">
          <div className="relative my-3">
            <div className="absolute inset-0 flex items-center">
              <span className="w-full border-t border-slate-800" />
            </div>
            <div className="relative flex justify-center text-xs uppercase">
              <span className="bg-slate-900 px-2 text-slate-500">Or use biometric</span>
            </div>
          </div>

          <button
            type="button"
            disabled={pending || fingerprintPending}
            onClick={handleFingerprintCheckIn}
            className="inline-flex h-14 w-full items-center justify-center gap-2 rounded-xl border border-cyan-500/40 bg-cyan-500/10 text-base font-semibold text-cyan-300 hover:bg-cyan-500/20 disabled:opacity-50"
          >
            {fingerprintPending ? (
              <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
            ) : (
              <Fingerprint className="h-5 w-5 text-cyan-400" aria-hidden="true" />
            )}
            {fingerprintPending ? "Scanning Touch ID / Fingerprint..." : "Touch ID / Fingerprint Check-in"}
          </button>
        </div>
      )}
    </form>
  );
}
