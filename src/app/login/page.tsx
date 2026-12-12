import { log } from "@/backend/logger";
import { redirect } from "next/navigation";
import { Dumbbell } from "lucide-react";
import { prisma } from "@/backend/prisma";
import bcrypt from "bcryptjs";
import { createSession } from "@/backend/session";
import { homePathFor } from "@/shared/permissions";
import { SubmitButton } from "@/frontend/components/SubmitButton";
import { headers } from "next/headers";
import { clientIp } from "@/backend/client-ip";
import { runInCompany } from "@/backend/tenancy/context";
import { companyForEmail } from "@/backend/tenancy/directory";
import { hitRateLimit, isRateLimited, resetRateLimit } from "@/backend/rate-limit";

const LOGIN_WINDOW_MS = 15 * 60 * 1000;
/** Failed passwords per account per window before a 15-minute lockout. */
const LOGIN_MAX_FAILURES = 5;
/**
 * Sign-in attempts per client IP per window — a flood cap for credential
 * stuffing across accounts (a whole gym can share one NAT IP). Guessing a
 * single account is limited separately by LOGIN_MAX_FAILURES.
 */
const LOGIN_MAX_PER_IP = Math.max(10, Number.parseInt(process.env.LOGIN_MAX_PER_IP ?? "100", 10) || 100);
/** bcrypt hash of a random string: compared against when the email is unknown. */
const DUMMY_BCRYPT_HASH = "$2b$12$.XuaeUrzNz7olSpLJ9t2uuQ2p30..NnKHmAW0og.UhDqIxDRA2BGC";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;

  async function login(formData: FormData) {
    "use server";
    const emailRaw = formData.get("email");
    const passwordRaw = formData.get("password");
    const email = typeof emailRaw === "string" ? emailRaw.trim().toLowerCase().slice(0, 254) : "";
    const password = typeof passwordRaw === "string" ? passwordRaw.slice(0, 200) : "";

    if (!email || !password) {
      redirect("/login?error=MissingCredentials");
    }

    // Each role lands on its own home (trainers → portal, chain owners → HQ).
    let outcome: { kind: "ok"; home: string } | { kind: "error"; code: string };
    try {
      const ip = clientIp(await headers());
      const emailKey = `login:email:${email}`;
      // Per-account lockout (failures only) + per-IP flood cap (all attempts).
      if (await isRateLimited(emailKey, LOGIN_MAX_FAILURES, LOGIN_WINDOW_MS)) {
        outcome = { kind: "error", code: "TooManyAttempts" };
      } else if (ip && (await hitRateLimit(`login:ip:${ip}`, LOGIN_MAX_PER_IP, LOGIN_WINDOW_MS)).limited) {
        outcome = { kind: "error", code: "TooManyAttempts" };
      } else {
        // Every query from here on goes to the company this email belongs to.
        outcome = await runInCompany(await companyForEmail(email), async (): Promise<typeof outcome> => {
        const user = await prisma.user.findUnique({ where: { email } });
        // Always run bcrypt so response time does not reveal whether the email exists.
        const passwordMatch = await bcrypt.compare(password, user?.password ?? DUMMY_BCRYPT_HASH);
        if (!user || !passwordMatch) {
          await hitRateLimit(emailKey, LOGIN_MAX_FAILURES, LOGIN_WINDOW_MS);
          return { kind: "error", code: "InvalidCredentials" };
        } else if (!user.isActive) {
          return { kind: "error", code: "AccountDisabled" };
        } else {
          await resetRateLimit(emailKey);
          await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
          await createSession(user.id, user.role, user.sessionVersion);
          return { kind: "ok", home: user.mustChangePassword ? "/account/password" : homePathFor(user.role) };
        }
        });
      }
    } catch (e: unknown) {
      // Never swallow silently: this is what made the old "Login 500" undiagnosable.
      log.error("login", "sign-in failed with an internal error", e);
      outcome = { kind: "error", code: "InternalError" };
    }

    redirect(outcome.kind === "ok" ? outcome.home : `/login?error=${outcome.code}`);
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-zinc-50 dark:bg-zinc-950">
      <div className="w-full max-w-md p-8 bg-card rounded-xl border border-border shadow-sm">
        <div className="flex flex-col items-center mb-8">
          <div className="h-12 w-12 bg-brand-500 rounded-xl flex items-center justify-center text-white mb-4">
            <Dumbbell size={24} />
          </div>
          <h1 className="text-2xl font-bold tracking-tight">Fitness Monitoring</h1>
          <p className="text-zinc-500 text-sm mt-1">Sign in to your account</p>
        </div>
        
        {error && (
          <div className="mb-6 p-3 bg-rose-500/10 text-rose-400 text-sm font-medium rounded-md border border-rose-500/30">
            {error === "InvalidCredentials" && "Invalid email or password."}
            {error === "MissingCredentials" && "Please enter both email and password."}
            {error === "AccountDisabled" && "This account has been deactivated. Contact your branch manager."}
            {error === "SessionExpired" && "Your session has expired. Please sign in again (demo previews: relaunch from Super-Admin → Demo)."}
            {error === "TooManyAttempts" && "Too many sign-in attempts. Please wait 15 minutes and try again."}
            {error === "InternalError" && "Sign-in is temporarily unavailable. Please try again; if it persists, contact your administrator."}
          </div>
        )}

        <form action={login} className="space-y-4">
          <div className="space-y-2">
            <label htmlFor="email" className="text-sm font-medium">Email</label>
            <input 
              id="email"
              type="email" 
              name="email"
              autoComplete="username"
              required
              className="w-full bg-background border border-border rounded-md h-10 px-3 text-sm focus:outline-none focus:ring-1 focus:ring-brand-500 transition-shadow" 
            />
          </div>
          <div className="space-y-2">
            <label htmlFor="password" className="text-sm font-medium">Password</label>
            <input 
              id="password"
              type="password" 
              name="password"
              autoComplete="current-password"
              required
              className="w-full bg-background border border-border rounded-md h-10 px-3 text-sm focus:outline-none focus:ring-1 focus:ring-brand-500 transition-shadow" 
            />
          </div>
          <SubmitButton>Sign In</SubmitButton>
        </form>
        <p className="mt-4 text-center text-sm"><a href="/forgot-password" className="text-muted-foreground underline">Forgot password?</a></p>
      </div>
    </div>
  );
}
