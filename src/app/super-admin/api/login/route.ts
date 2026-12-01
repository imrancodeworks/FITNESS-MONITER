import { NextResponse } from "next/server";
import { z } from "zod";
import { platformAdminLogin, platformCookieOptions } from "@/lib/platform-auth";
import { PLATFORM_ADMIN_COOKIE } from "@/lib/platform-session";
import { platformNotFound, platformSameOrigin, readPlatformJson } from "@/lib/platform-http";

const LoginInput = z.object({ email: z.string().max(254).default(""), password: z.string().max(512).default(""), code: z.string().max(32).default("") }).strict();

export async function POST(request: Request) {
  const hidden = platformNotFound(request);
  if (hidden) return hidden;
  if (!platformSameOrigin(request)) return NextResponse.json({ ok: false, error: "Sign-in request rejected." }, { status: 403, headers: { "Cache-Control": "no-store" } });
  const raw = await readPlatformJson(request);
  const parsed = LoginInput.safeParse(raw);
  if (!parsed.success) return NextResponse.json({ ok: false, error: "Invalid sign-in request." }, { status: 400, headers: { "Cache-Control": "no-store" } });
  const result = await platformAdminLogin({ ...parsed.data, headers: request.headers });
  if (!result.ok) return NextResponse.json({ ok: false, error: "Email, password, or authenticator code is incorrect." }, { status: 401, headers: { "Cache-Control": "no-store" } });
  const response = NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  response.cookies.set(PLATFORM_ADMIN_COOKIE, result.token, platformCookieOptions(new Date(Date.now() + 2 * 60 * 60 * 1000)));
  return response;
}
