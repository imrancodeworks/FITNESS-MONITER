import { NextResponse } from "next/server";
import { clientIp } from "@/backend/client-ip";
import { requirePlatformAdmin } from "@/backend/platform-auth";
import { createChain } from "@/backend/platform-chains";
import { platformApiError, platformNotFound, platformSameOrigin, readPlatformJson } from "@/backend/platform-http";
import { CreateChainSchema } from "@/backend/platform-schemas";

export async function POST(request: Request) {
  const hidden = platformNotFound(request);
  if (hidden) return hidden;
  if (!platformSameOrigin(request)) return NextResponse.json({ ok: false, error: "Request rejected." }, { status: 403 });
  const admin = await requirePlatformAdmin();
  if (!admin) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  const parsed = CreateChainSchema.safeParse(await readPlatformJson(request));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "Check the chain name, owner email and branch limit." }, { status: 400 });
  try {
    const chain = await createChain(parsed.data, admin, clientIp(request.headers));
    return NextResponse.json({ ok: true, chain }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) { return platformApiError(error, "Chain could not be created."); }
}
