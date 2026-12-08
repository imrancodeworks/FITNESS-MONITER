"use client";

import { useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { browserSupportsWebAuthn, startRegistration } from "@simplewebauthn/browser";

type Passkey = { id: string; deviceLabel: string; createdAt: string; lastUsedAt: string | null };
const noopSubscribe = () => () => {};
const dateFormat = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });
const inputClass = "w-full rounded-xl border border-white/15 bg-[#17212b] px-4 py-3 text-white outline-none focus:border-[#FFC300] focus:ring-2 focus:ring-[#FFC300]/30";

function guessLabel(): string {
  const ua = navigator.userAgent;
  if (/iPhone/i.test(ua)) return "iPhone (Face ID)";
  if (/iPad/i.test(ua)) return "iPad";
  if (/Android/i.test(ua)) return "Android (fingerprint)";
  if (/Mac/i.test(ua)) return "Mac (Touch ID)";
  if (/Windows/i.test(ua)) return "Windows Hello";
  return "Passkey";
}

async function errorFrom(response: Response, fallback: string): Promise<string> {
  const data = await response.json().catch(() => null) as { error?: string } | null;
  return data?.error ?? fallback;
}

export function PasskeyManager({ initial }: { initial: Passkey[] }) {
  const router = useRouter();
  const supported = useSyncExternalStore(noopSubscribe, browserSupportsWebAuthn, () => true);
  const defaultLabel = useSyncExternalStore(noopSubscribe, guessLabel, () => "Passkey");
  const [labelInput, setLabel] = useState<string | null>(null);
  const label = labelInput ?? defaultLabel;
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState("");
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [removing, setRemoving] = useState<Passkey | null>(null);
  const [removePassword, setRemovePassword] = useState("");


  async function add() {
    if (pending) return;
    if (!password) { setMessage({ tone: "error", text: "Confirm your password first." }); return; }
    setPending("add"); setMessage(null);
    try {
      const optionsResponse = await fetch("/super-admin/api/passkeys", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password }), cache: "no-store" });
      if (!optionsResponse.ok) throw new Error(await errorFrom(optionsResponse, "Could not start passkey setup."));
      const { options } = await optionsResponse.json();
      const attestation = await startRegistration({ optionsJSON: options });
      const verify = await fetch("/super-admin/api/passkeys/verify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ label: label.trim() || "Passkey", response: attestation }), cache: "no-store" });
      if (!verify.ok) throw new Error(await errorFrom(verify, "Passkey could not be verified."));
      setPassword("");
      setMessage({ tone: "ok", text: "Passkey added. Next sign-in will ask for Face ID / fingerprint." });
      router.refresh();
    } catch (err) {
      const name = err instanceof Error ? err.name : "";
      const text = name === "InvalidStateError" ? "This device already has a passkey for your account."
        : name === "NotAllowedError" || name === "AbortError" ? "Passkey prompt was cancelled or timed out."
        : err instanceof Error ? err.message : "Passkey setup failed.";
      setMessage({ tone: "error", text });
    } finally { setPending(""); }
  }

  async function remove() {
    if (!removing || pending) return;
    setPending("remove"); setMessage(null);
    try {
      const response = await fetch(`/super-admin/api/passkeys/${encodeURIComponent(removing.id)}`, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: removePassword }), cache: "no-store" });
      if (!response.ok) throw new Error(await errorFrom(response, "Could not remove passkey."));
      setRemoving(null); setRemovePassword("");
      setMessage({ tone: "ok", text: "Passkey removed." });
      router.refresh();
    } catch (err) { setMessage({ tone: "error", text: err instanceof Error ? err.message : "Could not remove passkey." }); }
    finally { setPending(""); }
  }

  return <div className="mt-8 space-y-6">
    {message && <p role={message.tone === "error" ? "alert" : "status"} className={`rounded-xl border px-4 py-3 text-sm ${message.tone === "error" ? "border-[#C70039]/40 bg-[#C70039]/15" : "border-[#DAF7A6]/30 bg-[#DAF7A6]/10 text-[#DAF7A6]"}`}>{message.text}</p>}
    <section className="rounded-2xl border border-white/10 bg-[#2C3E50] p-5">
      <h2 className="font-semibold">Add a passkey on this device</h2>
      {!supported ? <p className="mt-2 text-sm text-[#FFC300]">This browser does not support passkeys. Open this page in Safari (iPhone) or Chrome (Android).</p> : <>
        <p className="mt-1 text-sm text-white/55">Open this page on your iPhone to use Face ID, or on your Android phone to use fingerprint.</p>
        <div className="mt-4 grid gap-3 md:grid-cols-[1fr_1fr_auto] md:items-end">
          <label className="text-sm text-white/70">Device name<input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={60} className={`${inputClass} mt-1`} /></label>
          <label className="text-sm text-white/70">Confirm password<input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} maxLength={200} className={`${inputClass} mt-1`} /></label>
          <button type="button" onClick={add} disabled={Boolean(pending)} className="rounded-xl bg-[#FF5733] px-5 py-3 font-semibold disabled:opacity-50">{pending === "add" ? "Waiting for device…" : "Add passkey"}</button>
        </div>
      </>}
    </section>
    <section className="overflow-hidden rounded-2xl border border-white/10 bg-[#2C3E50]">
      <h2 className="border-b border-white/10 px-5 py-4 font-semibold">Your passkeys</h2>
      {initial.length === 0 ? <p className="px-5 py-8 text-sm text-white/55">No passkeys yet.</p> : <ul>{initial.map((item) => <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-white/5 px-5 py-4 first:border-t-0">
        <div><p className="font-medium">{item.deviceLabel}</p><p className="text-xs text-white/45">Added {dateFormat.format(new Date(item.createdAt))} · {item.lastUsedAt ? `last used ${dateFormat.format(new Date(item.lastUsedAt))}` : "never used"}</p></div>
        <button type="button" onClick={() => { setRemoving(item); setRemovePassword(""); }} className="rounded-lg border border-[#C70039]/50 px-3 py-2 text-sm text-white hover:bg-[#C70039]/20">Remove</button>
      </li>)}</ul>}
    </section>
    {removing && <div role="dialog" aria-modal="true" aria-labelledby="remove-passkey-title" className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4">
      <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#2C3E50] p-6">
        <h2 id="remove-passkey-title" className="text-lg font-semibold">Remove “{removing.deviceLabel}”?</h2>
        <p className="mt-2 text-sm text-white/60">That device will no longer be able to sign in. {initial.length === 1 ? "This is your last passkey: sign-in falls back to your authenticator app code." : ""}</p>
        <label className="mt-4 block text-sm text-white/70">Confirm password<input type="password" autoFocus autoComplete="current-password" value={removePassword} onChange={(e) => setRemovePassword(e.target.value)} className={`${inputClass} mt-1`} /></label>
        <div className="mt-5 flex justify-end gap-2"><button type="button" onClick={() => setRemoving(null)} className="rounded-lg border border-white/15 px-4 py-2 text-sm">Cancel</button><button type="button" onClick={remove} disabled={!removePassword || Boolean(pending)} className="rounded-lg bg-[#C70039] px-4 py-2 text-sm font-semibold disabled:opacity-50">{pending === "remove" ? "Removing…" : "Remove passkey"}</button></div>
      </div>
    </div>}
  </div>;
}
