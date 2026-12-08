import type { Metadata } from "next";
import { PlatformLoginForm } from "./login-form";

export const metadata: Metadata = { title: "Platform Admin Sign In | Aimrix" };

export default function PlatformLoginPage() {
  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-10">
      <section className="w-full max-w-md rounded-3xl border border-white/10 bg-[#2C3E50] p-6 shadow-2xl shadow-black/30 sm:p-9">
        <div className="mb-8 flex items-center gap-3">
          <div aria-hidden="true" className="grid size-11 place-items-center rounded-2xl bg-[#FF5733] text-lg font-black text-white">A</div>
          <div><p className="text-sm font-semibold tracking-wide text-[#DAF7A6]">AIMRIX PLATFORM</p><p className="text-xs text-white/60">Restricted operator access</p></div>
        </div>
        <h1 className="text-2xl font-bold sm:text-3xl">Sign in securely</h1>
        <p className="mt-2 text-sm text-white/65">Password plus your passkey — Face ID on iPhone, fingerprint on Android.</p>
        <PlatformLoginForm />
        <p className="mt-6 text-center text-xs text-white/40">Protected with isolated sessions and phishing-resistant two-step verification</p>
      </section>
    </main>
  );
}
