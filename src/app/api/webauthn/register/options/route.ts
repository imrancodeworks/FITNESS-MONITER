import { NextRequest, NextResponse } from "next/server";
import { guardFeatureForApi } from "@/lib/feature-flags";
import { hitRateLimit } from "@/lib/rate-limit";
import { clientIp } from "@/lib/client-ip";
import { getMemberRegistrationOptions } from "@/lib/webauthn";
import { getStaffContext } from "@/lib/auth-guard";

export async function POST(req: NextRequest) {
  try {
    const staff = await getStaffContext();
    const body = await req.json();
    const memberId = String(body.memberId || "").trim();
    const gymId = staff?.activeGymId || String(body.gymId || "").trim();

    if (!gymId || !memberId) {
      return NextResponse.json({ error: "gymId and memberId are required." }, { status: 400 });
    }

    // 1. Feature flag guard
    const blocked = await guardFeatureForApi(gymId, "mobile_fingerprint_checkin");
    if (blocked) return blocked;

    // 2. Rate limiting
    const ip = clientIp(req.headers);
    const rl = await hitRateLimit(`webauthn_reg_opts:${ip}:${gymId}`, 20, 60 * 1000);
    if (rl.limited) {
      return NextResponse.json({ error: "Too many requests. Please wait a moment." }, { status: 429 });
    }

    const options = await getMemberRegistrationOptions(gymId, memberId);

    return NextResponse.json({
      options,
      challenge: options.challenge,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to generate registration options." },
      { status: 400 }
    );
  }
}
