import { NextResponse } from "next/server";
import { clientIp } from "@/backend/client-ip";
import { requirePlatformAdmin } from "@/backend/platform-auth";
import { mutateChain } from "@/backend/platform-chains";
import { platformApiError, platformNotFound, platformSameOrigin, readPlatformJson } from "@/backend/platform-http";
import { ChainMutationSchema } from "@/backend/platform-schemas";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const hidden = platformNotFound(request);
  if (hidden) return hidden;
  if (!platformSameOrigin(request)) return NextResponse.json({ ok: false, error: "Request rejected." }, { status: 403 });
  const admin = await requirePlatformAdmin();
  if (!admin) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  const parsed = ChainMutationSchema.safeParse(await readPlatformJson(request));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "Invalid branch request." }, { status: 400 });
  const { id } = await context.params;
  try {
    const result = await mutateChain(id, parsed.data, admin, clientIp(request.headers));
    return NextResponse.json({ ok: true, result }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return platformApiError(error, "Branch change failed."); }
}
