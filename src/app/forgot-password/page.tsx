import Link from "next/link";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Forgot password" };

const HELP = [
  ["Front desk or trainer", "Ask your gym manager. On the Staff page they press Reset password and give you a temporary one."],
  ["Owner or manager", "Contact your software provider. They confirm it is you and give you a temporary password."],
  ["Gym member", "You have no password. Sign in on the Member Pass with a code sent to your WhatsApp."],
];

export default function ForgotPasswordPage() {
  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <div className="card-surface w-full max-w-md space-y-5 p-6">
        <h1 className="text-xl font-bold">Forgot password?</h1>
        <dl className="space-y-4 text-sm">
          {HELP.map(([who, what]) => (
            <div key={who}>
              <dt className="font-semibold">{who}</dt>
              <dd className="mt-1 text-slate-400">{what}</dd>
            </div>
          ))}
        </dl>
        <p className="text-sm text-slate-400">A temporary password works once: you choose your own at the next sign-in.</p>
        <div className="flex flex-wrap gap-4 text-sm font-medium">
          <Link href="/login" className="underline">Back to sign in</Link>
          <Link href="/m/login" className="underline">Member Pass sign in</Link>
        </div>
      </div>
    </div>
  );
}
