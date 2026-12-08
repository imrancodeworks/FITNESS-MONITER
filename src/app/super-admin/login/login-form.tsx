"use client";

import { useState, useSyncExternalStore, type FormEvent } from "react";
import { browserSupportsWebAuthn, startAuthentication } from "@simplewebauthn/browser";

const noopSubscribe = () => () => {};
const inputClass = "w-full rounded-xl border border-white/15 bg-[#17212b] px-4 py-3 text-white outline-none focus:border-[#FFC300] focus:ring-2 focus:ring-[#FFC300]/30";

function passkeyErrorMessage(error: unknown): string {
  const name = error instanceof Error ? error.name : "";
  if (name === "NotAllowedError" || name === "AbortError") return "Passkey prompt was cancelled or timed out. Try again.";
  if (name === "SecurityError") return "Passkeys are not available on this address. Use the official HTTPS domain.";
  return "Sign-in failed. Check your email, password, and passkey.";
}

export function PlatformLoginForm() {
  const [pending, setPending] = useState<"" | "passkey" | "code">("");
  const [error, setError] = useState("");
  const supportsPasskey = useSyncExternalStore(noopSubscribe, browserSupportsWebAuthn, () => true);
  const [preferCode, setUseCode] = useState(false);
  const useCode = preferCode || !supportsPasskey;

  async function postLogin(body: Record<string, unknown>): Promise<string | null> {
    const response = await fetch("/super-admin/api/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store" });
    if (response.ok) return null;
    if (response.status === 429) return "Too many attempts. Wait 30 minutes and try again.";
    const data = await response.json().catch(() => null) as { error?: string } | null;
    return data?.error ?? "Sign-in failed.";
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email") ?? "").trim();
    const password = String(form.get("password") ?? "");
    if (!email || !password) { setError("Enter your email and password."); return; }
    setError("");
    if (useCode) {
      const code = String(form.get("code") ?? "").trim();
      if (!/^\d{6}$/.test(code)) { setError("Enter the 6-digit code from your authenticator app."); return; }
      setPending("code");
      try {
        const failure = await postLogin({ email, password, code });
        if (failure) throw new Error(failure);
        window.location.assign("/super-admin");
      } catch (err) {
        setError(err instanceof Error ? err.message : "Sign-in failed.");
        setPending("");
      }
      return;
    }
    setPending("passkey");
    try {
      const optionsResponse = await fetch("/super-admin/api/login/options", { method: "POST", cache: "no-store" });
      const optionsData = await optionsResponse.json().catch(() => null) as { ok?: boolean; options?: Parameters<typeof startAuthentication>[0]["optionsJSON"]; error?: string } | null;
      if (!optionsResponse.ok || !optionsData?.options) throw new Error(optionsData?.error ?? "Could not start passkey sign-in.");
      const assertion = await startAuthentication({ optionsJSON: optionsData.options });
      const failure = await postLogin({ email, password, assertion });
      if (failure) throw new Error(failure);
      window.location.assign("/super-admin");
    } catch (err) {
      setError(err instanceof Error && !["NotAllowedError", "AbortError", "SecurityError"].includes(err.name) ? err.message : passkeyErrorMessage(err));
      setPending("");
    }
  }

  return (
    <form onSubmit={submit} className="mt-8 space-y-5" noValidate>
      <div>
        <label htmlFor="email" className="mb-2 block text-sm font-medium text-[#DAF7A6]">Email</label>
        <input id="email" name="email" type="email" autoComplete="username webauthn" required maxLength={254} className={inputClass} />
      </div>
      <div>
        <label htmlFor="password" className="mb-2 block text-sm font-medium text-[#DAF7A6]">Password</label>
        <input id="password" name="password" type="password" autoComplete="current-password" required maxLength={200} className={inputClass} />
      </div>
      {useCode && (
        <div>
          <label htmlFor="code" className="mb-2 block text-sm font-medium text-[#DAF7A6]">Authenticator code</label>
          <input id="code" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required className={`${inputClass} font-mono tracking-[0.35em]`} />
          <p className="mt-2 text-xs text-white/45">Only works until you register a passkey (then Face ID / fingerprint is required).</p>
        </div>
      )}
      {error && <p role="alert" className="rounded-xl border border-[#C70039]/40 bg-[#C70039]/15 px-4 py-3 text-sm text-white">{error}</p>}
      <button type="submit" disabled={Boolean(pending)} className="w-full rounded-xl bg-[#FF5733] px-4 py-3 font-semibold text-white transition hover:bg-[#e84c2a] disabled:cursor-wait disabled:opacity-60">
        {pending === "passkey" ? "Waiting for Face ID / fingerprint…" : pending === "code" ? "Verifying…" : useCode ? "Sign in with code" : "Sign in with passkey"}
      </button>
      {supportsPasskey && (
        <button type="button" onClick={() => { setUseCode((value) => !value); setError(""); }} disabled={Boolean(pending)} className="w-full text-center text-sm text-[#DAF7A6] hover:underline disabled:opacity-50">
          {useCode ? "Use passkey (Face ID / fingerprint) instead" : "Use authenticator app code instead"}
        </button>
      )}
      {!supportsPasskey && <p className="text-xs text-[#FFC300]">This browser does not support passkeys. Use a current Safari, Chrome, or Edge for Face ID / fingerprint sign-in.</p>}
    </form>
  );
}
