import { redirect } from "next/navigation";
import { connection } from "next/server";
import { KeyRound } from "lucide-react";
import { getStaffContext } from "@/backend/auth-guard";
import { homePathFor } from "@/shared/permissions";
import ChangePasswordForm from "@/frontend/components/staff/ChangePasswordForm";

export const metadata = { title: "Change password" };

/** Forced on first sign-in / after a reset; also usable any time from a direct link. */
export default async function ChangePasswordPage() {
  await connection();
  const ctx = await getStaffContext();
  if (!ctx) redirect("/logout");

  return (
    <main className="mx-auto mt-16 w-full max-w-md space-y-6 px-4">
      <div className="text-center">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-cyan-500/10 ring-1 ring-cyan-500/30">
          <KeyRound className="h-7 w-7 text-cyan-400" aria-hidden="true" />
        </div>
        <h1 className="text-2xl font-bold text-white">{ctx.mustChangePassword ? "Choose your password" : "Change password"}</h1>
        <p className="mt-1 text-sm text-slate-400">
          {ctx.mustChangePassword
            ? `Welcome, ${ctx.name.split(" ")[0]}. Replace your temporary password to continue.`
            : "Use at least 10 characters."}
        </p>
      </div>
      <ChangePasswordForm cancelHref={ctx.mustChangePassword ? null : homePathFor(ctx.role)} />
    </main>
  );
}
