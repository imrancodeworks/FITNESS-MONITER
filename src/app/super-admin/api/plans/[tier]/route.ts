import { NextResponse } from "next/server";
import type { PlanTier } from "@prisma/client";
import { clientIp } from "@/backend/client-ip";
import { requirePlatformAdmin } from "@/backend/platform-auth";
import { platformApiError, platformNotFound, platformSameOrigin, readPlatformJson } from "@/backend/platform-http";
import { PlatformPlanRuleSchema } from "@/backend/platform-schemas";
import { PLAN_TIERS, savePlanRule } from "@/backend/plan-rules";

const NO_STORE = { "Cache-Control": "no-store" };

export async function POST(request: Request, context: { params: Promise<{ tier: string }> }) {
  const hidden = platformNotFound(request);
  if (hidden) return hidden;
  if (!platformSameOrigin(request)) return NextResponse.json({ ok: false, error: "Request rejected." }, { status: 403, headers: NO_STORE });
  const admin = await requirePlatformAdmin();
  if (!admin) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401, headers: NO_STORE });
  const { tier } = await context.params;
  if (!PLAN_TIERS.includes(tier as PlanTier)) return NextResponse.json({ ok: false, error: "Unknown plan." }, { status: 404, headers: NO_STORE });
  const parsed = PlatformPlanRuleSchema.safeParse(await readPlatformJson(request));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "Invalid plan rule." }, { status: 400, headers: NO_STORE });
  try {
    const result = await savePlanRule(tier as PlanTier, "reset" in parsed.data ? null : parsed.data, admin, clientIp(request.headers));
    return NextResponse.json({ ok: true, membersMoved: result.membersMoved, staffMoved: result.staffMoved }, { headers: NO_STORE });
  } catch (error) { return platformApiError(error, "Plan rule could not be saved."); }
}
