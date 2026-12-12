import { NextResponse } from "next/server";
import { z } from "zod";
import { clientIp } from "@/backend/client-ip";
import { requirePlatformAdmin } from "@/backend/platform-auth";
import { platformApiError, platformNotFound, platformSameOrigin, readPlatformJson } from "@/backend/platform-http";
import { switchDemoGymTier } from "@/backend/demo-sandbox";
import { prisma } from "@/backend/prisma";

const Input = z.object({ planTier: z.enum(["STARTER", "GROWTH_PRO", "ENTERPRISE"]) }).strict();

export async function POST(request: Request) {
  const hidden = platformNotFound(request);
  if (hidden) return hidden;
  if (!platformSameOrigin(request)) return NextResponse.json({ ok: false, error: "Request rejected." }, { status: 403, headers: { "Cache-Control": "no-store" } });
  const admin = await requirePlatformAdmin();
  if (!admin) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  const parsed = Input.safeParse(await readPlatformJson(request));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "Choose a valid demo tier." }, { status: 400 });
  const demo = await prisma.gym.findUnique({ where: { slug: "aimrix-demo" }, select: { id: true } });
  if (!demo) return NextResponse.json({ ok: false, error: "Reset the demo sandbox first." }, { status: 404, headers: { "Cache-Control": "no-store" } });
  try {
    const result = await switchDemoGymTier(demo.id, parsed.data.planTier, admin, clientIp(request.headers));
    return NextResponse.json({ ok: true, result }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return platformApiError(error, "Demo tier could not be changed."); }
}

