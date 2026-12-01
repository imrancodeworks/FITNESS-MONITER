import { NextRequest, NextResponse } from "next/server";
import { guardFeatureForApi } from "@/lib/feature-flags";
import { hitRateLimit } from "@/lib/rate-limit";
import { clientIp } from "@/lib/client-ip";
import { getFingerprintAuthOptions } from "@/lib/webauthn";
import { getGymSubscriptionLifecycle } from "@/lib/entitlements";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const gymId = String(body.gymId || "").trim();
    const memberId = body.memberId ? String(body.memberId).trim() : undefined;

    if (!gymId) {
      return NextResponse.json({ error: "gymId is required." }, { status: 400 });
    }
    const lifecycle = await getGymSubscriptionLifecycle(gymId);
    if (lifecycle.status === "SUSPENDED" || lifecycle.status === "NOT_FOUND") {
      return NextResponse.json({ error: "SUBSCRIPTION_SUSPENDED" }, { status: 403, headers: { "Cache-Control": "no-store" } });
    }

    // 1. Feature flag guard
    const blocked = await guardFeatureForApi(gymId, "mobile_fingerprint_checkin");
    if (blocked) return blocked;

    // 2. Rate limiting
    const ip = clientIp(req.headers);
    const rl = await hitRateLimit(`webauthn_auth_opts:${ip}:${gymId}`, 30, 60 * 1000);
    if (rl.limited) {
      return NextResponse.json({ error: "Too many requests. Please wait a moment." }, { status: 429 });
    }

    const options = await getFingerprintAuthOptions(gymId, memberId);

    return NextResponse.json({
      options,
      challenge: options.challenge,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to generate check-in options." },
      { status: 400 }
    );
  }
}
