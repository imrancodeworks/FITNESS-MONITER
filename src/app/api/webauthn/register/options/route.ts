import { NextRequest, NextResponse } from "next/server";
import { guardFeatureForApi } from "@/lib/feature-flags";
import { hitRateLimit } from "@/lib/rate-limit";
import { clientIp } from "@/lib/client-ip";
import { getMemberRegistrationOptions } from "@/lib/webauthn";
import { getStaffContext, hasBranchAccess } from "@/lib/auth-guard";
import { getGymSubscriptionLifecycle } from "@/lib/entitlements";
import { getMemberSessionId } from "@/lib/member-auth";

export async function POST(req: NextRequest) {
  try {
    const staff = await getStaffContext();
    const memberSessionId = await getMemberSessionId();
    const body = await req.json();
    const memberId = String(body.memberId || "").trim();
    const gymId = staff?.activeGymId || String(body.gymId || "").trim();

    if (!gymId || !memberId) {
      return NextResponse.json({ error: "gymId and memberId are required." }, { status: 400 });
    }
    const lifecycle = await getGymSubscriptionLifecycle(gymId);
    if (lifecycle.status === "SUSPENDED" || lifecycle.status === "NOT_FOUND") {
      return NextResponse.json({ error: "SUBSCRIPTION_SUSPENDED" }, { status: 403, headers: { "Cache-Control": "no-store" } });
    }

    // Verify authorization: must be either authenticated staff for this gym OR the member themselves
    const isAuthorizedStaff = staff && (staff.activeGymId === gymId || (await hasBranchAccess(staff, gymId)));
    const isAuthorizedMember = memberSessionId && memberSessionId === memberId;

    if (!isAuthorizedStaff && !isAuthorizedMember) {
      return NextResponse.json(
        { error: "Unauthorized. Staff login or member pass authentication required." },
        { status: 401 }
      );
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
