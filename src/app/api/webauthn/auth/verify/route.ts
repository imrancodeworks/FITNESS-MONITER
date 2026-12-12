import { inGymCompany } from "@/backend/tenancy/registry";
import { NextRequest, NextResponse } from "next/server";
import { readJsonRequest, WebAuthnAuthVerifyBody } from "@/backend/route-schemas";
import { guardFeatureForApi } from "@/backend/feature-flags";
import { hitPlanRateLimit } from "@/backend/plan-rules";
import { clientIp } from "@/backend/client-ip";
import { publicWebAuthnError } from "@/backend/webauthn-errors";
import { verifyFingerprintCheckIn } from "@/backend/webauthn";
import { getGymSubscriptionLifecycle } from "@/backend/entitlements";

export async function POST(req: NextRequest) {
  try {
    const body = await readJsonRequest(req, 32_768);
    if (!body.ok) return NextResponse.json({ error: body.error }, { status: body.status });
    const parsed = WebAuthnAuthVerifyBody.safeParse(body.value);
    if (!parsed.success) return NextResponse.json({ error: "Invalid request." }, { status: 400 });
    const { gymId, challenge } = parsed.data;
    return await inGymCompany(gymId, async () => {
    const response = parsed.data.response as unknown as Parameters<typeof verifyFingerprintCheckIn>[2];
    const lifecycle = await getGymSubscriptionLifecycle(gymId);
    if (lifecycle.status === "SUSPENDED" || lifecycle.status === "NOT_FOUND") {
      return NextResponse.json({ error: "SUBSCRIPTION_SUSPENDED" }, { status: 403, headers: { "Cache-Control": "no-store" } });
    }

    // 1. Feature flag guard
    const blocked = await guardFeatureForApi(gymId, "mobile_fingerprint_checkin");
    if (blocked) return blocked;

    // 2. Rate limiting
    const ip = clientIp(req.headers);
    const rl = await hitPlanRateLimit(gymId, "fingerprintCheckinsPerMinute", `vfy:${ip ?? "unknown"}`);
    if (rl.limited) {
      return NextResponse.json({ error: "Too many verification attempts. Please wait a moment." }, { status: 429 });
    }

    const result = await verifyFingerprintCheckIn(gymId, challenge, response);

    return NextResponse.json({
      success: true,
      ...result,
    });
    });
  } catch (err) {
    return NextResponse.json(
      { error: publicWebAuthnError(err, "Fingerprint verification failed.") },
      { status: 400 }
    );
  }
}
