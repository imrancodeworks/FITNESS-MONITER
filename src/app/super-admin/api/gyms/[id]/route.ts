import { NextResponse } from "next/server";
import { clientIp } from "@/backend/client-ip";
import { requirePlatformAdmin } from "@/backend/platform-auth";
import { mutatePlatformGym } from "@/backend/platform-governance";
import { platformApiError, platformNotFound, platformSameOrigin, readPlatformJson } from "@/backend/platform-http";
import { PlatformGymMutationSchema } from "@/backend/platform-schemas";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const hidden = platformNotFound(request);
  if (hidden) return hidden;
  if (!platformSameOrigin(request)) return NextResponse.json({ ok: false, error: "Request rejected." }, { status: 403 });
  const admin = await requirePlatformAdmin();
  if (!admin) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  const parsed = PlatformGymMutationSchema.safeParse(await readPlatformJson(request));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "Invalid control request." }, { status: 400 });
  const { id } = await context.params;
  try {
    const result = await mutatePlatformGym({ gymId: id, ...parsed.data } as Parameters<typeof mutatePlatformGym>[0], admin, clientIp(request.headers));
    return NextResponse.json({ ok: true, result }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return platformApiError(error, "Gym control action failed."); }
}
