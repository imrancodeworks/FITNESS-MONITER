import { NextResponse } from "next/server";
import { requirePlatformAdmin } from "@/backend/platform-auth";
import { listPlatformAudit } from "@/backend/platform-governance";
import { platformNotFound } from "@/backend/platform-http";

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export async function GET(request: Request) {
  const hidden = platformNotFound(request);
  if (hidden) return hidden;
  const admin = await requirePlatformAdmin();
  if (!admin) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  const params = new URL(request.url).searchParams;
  const pageValue = Number(params.get("page") ?? 1);
  const result = await listPlatformAudit({
    action: params.get("action") ?? undefined,
    gymId: params.get("gymId") ?? undefined,
    from: DAY_RE.test(params.get("from") ?? "") ? params.get("from")! : undefined,
    to: DAY_RE.test(params.get("to") ?? "") ? params.get("to")! : undefined,
    page: Number.isSafeInteger(pageValue) && pageValue > 0 ? pageValue : 1,
  });
  return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
}
