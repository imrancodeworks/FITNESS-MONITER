import { NextResponse } from "next/server";
import { z } from "zod";
import { clientIp } from "@/backend/client-ip";
import { requirePlatformAdmin } from "@/backend/platform-auth";
import { platformApiError, platformNotFound, platformSameOrigin, readPlatformJson } from "@/backend/platform-http";
import { resetDemoGymSandbox } from "@/backend/demo-sandbox";

const Input = z.object({ confirm: z.literal(true) }).strict();

export async function POST(request: Request) {
  const hidden = platformNotFound(request);
  if (hidden) return hidden;
  if (!platformSameOrigin(request)) return NextResponse.json({ ok: false, error: "Request rejected." }, { status: 403, headers: { "Cache-Control": "no-store" } });
  const admin = await requirePlatformAdmin();
  if (!admin) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  if (!Input.safeParse(await readPlatformJson(request)).success) return NextResponse.json({ ok: false, error: "Confirm the demo reset request." }, { status: 400 });
  try {
    const result = await resetDemoGymSandbox(admin, clientIp(request.headers));
    return NextResponse.json({ ok: true, result }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return platformApiError(error, "Demo reset failed."); }
}

