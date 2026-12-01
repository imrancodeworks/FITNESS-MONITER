"use client";

import { useState, type FormEvent } from "react";

export function PlatformLoginForm() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError("");
    const form = new FormData(event.currentTarget);
    try {
      const response = await fetch("/super-admin/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: form.get("email"), password: form.get("password"), code: form.get("code") }),
        cache: "no-store",
      });
      if (!response.ok) throw new Error("Sign-in failed.");
      window.location.assign("/super-admin");
    } catch {
      setError("Sign-in failed. Check your credentials and authenticator code.");
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} className="mt-8 space-y-5" noValidate>
      <div>
        <label htmlFor="email" className="mb-2 block text-sm font-medium text-[#DAF7A6]">Email</label>
        <input id="email" name="email" type="email" autoComplete="username" required maxLength={254} className="w-full rounded-xl border border-white/15 bg-[#17212b] px-4 py-3 text-white outline-none focus:border-[#FFC300] focus:ring-2 focus:ring-[#FFC300]/30" />
      </div>
      <div>
        <label htmlFor="password" className="mb-2 block text-sm font-medium text-[#DAF7A6]">Password</label>
        <input id="password" name="password" type="password" autoComplete="current-password" required maxLength={200} className="w-full rounded-xl border border-white/15 bg-[#17212b] px-4 py-3 text-white outline-none focus:border-[#FFC300] focus:ring-2 focus:ring-[#FFC300]/30" />
      </div>
      <div>
        <label htmlFor="code" className="mb-2 block text-sm font-medium text-[#DAF7A6]">Authenticator code</label>
        <input id="code" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required className="w-full rounded-xl border border-white/15 bg-[#17212b] px-4 py-3 font-mono tracking-[0.35em] text-white outline-none focus:border-[#FFC300] focus:ring-2 focus:ring-[#FFC300]/30" />
      </div>
      {error && <p role="alert" className="rounded-xl border border-[#C70039]/40 bg-[#C70039]/15 px-4 py-3 text-sm text-white">{error}</p>}
      <button type="submit" disabled={pending} className="w-full rounded-xl bg-[#FF5733] px-4 py-3 font-semibold text-white transition hover:bg-[#e84c2a] disabled:cursor-wait disabled:opacity-60">
        {pending ? "Verifying…" : "Sign in securely"}
      </button>
    </form>
  );
}
