import { NextRequest, NextResponse } from "next/server";
import { guardFeatureForApi } from "@/lib/feature-flags";
import { hitRateLimit } from "@/lib/rate-limit";
import { clientIp } from "@/lib/client-ip";
import { verifyAndSaveRegistration } from "@/lib/webauthn";
import { getStaffContext } from "@/lib/auth-guard";

export async function POST(req: NextRequest) {
  try {
    const staff = await getStaffContext();
    const body = await req.json();
    const memberId = String(body.memberId || "").trim();
    const gymId = staff?.activeGymId || String(body.gymId || "").trim();
    const challenge = String(body.challenge || "").trim();
    const response = body.response;
    const deviceLabel = body.deviceLabel ? String(body.deviceLabel).trim() : undefined;

    if (!gymId || !memberId || !challenge || !response) {
      return NextResponse.json(
        { error: "gymId, memberId, challenge, and response are required." },
        { status: 400 }
      );
    }

    // 1. Feature flag guard
    const blocked = await guardFeatureForApi(gymId, "mobile_fingerprint_checkin");
    if (blocked) return blocked;

    // 2. Rate limiting
    const ip = clientIp(req.headers);
    const rl = await hitRateLimit(`webauthn_reg_vfy:${ip}:${gymId}`, 20, 60 * 1000);
    if (rl.limited) {
      return NextResponse.json({ error: "Too many verification attempts. Please wait a moment." }, { status: 429 });
    }

    const result = await verifyAndSaveRegistration(gymId, memberId, challenge, response, deviceLabel);

    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to register fingerprint." },
      { status: 400 }
    );
  }
}
