import { NextResponse } from "next/server";
import { clientIp } from "@/backend/client-ip";
import { requirePlatformAdmin, recordPlatformLogout } from "@/backend/platform-auth";
import { PLATFORM_ADMIN_COOKIE, platformCookieOptions } from "@/backend/platform-session";
import { platformNotFound, platformSameOrigin } from "@/backend/platform-http";

export async function POST(request: Request) {
  const hidden = platformNotFound(request);
  if (hidden) return hidden;
  if (!platformSameOrigin(request)) return NextResponse.json({ ok: false }, { status: 403, headers: { "Cache-Control": "no-store" } });
  const admin = await requirePlatformAdmin();
  if (admin) await recordPlatformLogout(admin, clientIp(request.headers));
  const response = NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  response.cookies.set(PLATFORM_ADMIN_COOKIE, "", { ...platformCookieOptions(new Date(0)), maxAge: 0 });
  return response;
}
