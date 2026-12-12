import { NextResponse } from "next/server";
import { z } from "zod";
import { clientIp } from "@/backend/client-ip";
import { requirePlatformAdmin } from "@/backend/platform-auth";
import { platformApiError, platformNotFound, platformSameOrigin, readPlatformJson } from "@/backend/platform-http";
import { launchDemoRolePreview } from "@/backend/demo-sandbox";
import { DEMO_PREVIEW_TTL_SECONDS, SESSION_COOKIE, sessionCookieOptions } from "@/backend/session";
import { prisma } from "@/backend/prisma";

const Input = z.object({ role: z.enum(["BRANCH_MANAGER", "FRONT_DESK", "TRAINER"]) }).strict();

export async function POST(request: Request) {
  const hidden = platformNotFound(request);
  if (hidden) return hidden;
  if (!platformSameOrigin(request)) return NextResponse.json({ ok: false, error: "Request rejected." }, { status: 403, headers: { "Cache-Control": "no-store" } });
  const admin = await requirePlatformAdmin();
  if (!admin) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  const parsed = Input.safeParse(await readPlatformJson(request));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "Choose a valid demo role." }, { status: 400 });
  const demo = await prisma.gym.findUnique({ where: { slug: "aimrix-demo" }, select: { id: true } });
  if (!demo) return NextResponse.json({ ok: false, error: "Reset the demo sandbox first." }, { status: 404, headers: { "Cache-Control": "no-store" } });
  try {
    const preview = await launchDemoRolePreview(demo.id, parsed.data.role, admin, clientIp(request.headers));
    const response = NextResponse.json({ ok: true, destination: preview.destination, expiresAt: preview.expiresAt.toISOString() }, { headers: { "Cache-Control": "no-store" } });
    response.cookies.set(SESSION_COOKIE, preview.token, { ...sessionCookieOptions(preview.expiresAt), maxAge: DEMO_PREVIEW_TTL_SECONDS });
    return response;
  } catch (error) { return platformApiError(error, "Demo role preview could not be launched."); }
}

