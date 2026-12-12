import { NextResponse } from "next/server";
import { ACTIVE_GYM_COOKIE } from "@/backend/auth-guard";
import { requirePlatformAdmin } from "@/backend/platform-auth";
import { platformNotFound, platformSameOrigin } from "@/backend/platform-http";
import { SESSION_COOKIE } from "@/backend/session";

/** Clears the gym preview while preserving the isolated Path=/super-admin session. */
export async function POST(request: Request) {
  const hidden = platformNotFound(request);
  if (hidden) return hidden;
  if (!platformSameOrigin(request)) return NextResponse.json({ ok: false, error: "Request rejected." }, { status: 403, headers: { "Cache-Control": "no-store" } });
  const admin = await requirePlatformAdmin();
  if (!admin) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  const response = NextResponse.redirect(new URL("/super-admin/demo", request.url), 303);
  response.headers.set("Cache-Control", "no-store");
  response.cookies.set(SESSION_COOKIE, "", { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 0 });
  response.cookies.set(ACTIVE_GYM_COOKIE, "", { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 0 });
  return response;
}
