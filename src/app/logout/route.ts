import { NextResponse, type NextRequest } from "next/server";
import { ACTIVE_GYM_COOKIE } from "@/backend/auth-guard";
import { SESSION_COOKIE, sessionCookieOptions } from "@/backend/session";

export const dynamic = "force-dynamic";

/** Clears a stale/invalid staff session (e.g. deleted user) and returns to sign-in. */
export function GET(req: NextRequest) {
  const res = NextResponse.redirect(new URL("/login", req.url));
  const expired = sessionCookieOptions(new Date(0));
  res.cookies.set(SESSION_COOKIE, "", expired);
  res.cookies.set(ACTIVE_GYM_COOKIE, "", expired);
  return res;
}
