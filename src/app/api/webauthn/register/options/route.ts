import { inGymCompany } from "@/backend/tenancy/registry";
import { NextRequest, NextResponse } from "next/server";
import { readJsonRequest, WebAuthnRegisterOptionsBody } from "@/backend/route-schemas";
import { guardFeatureForApi } from "@/backend/feature-flags";
import { hitRateLimit } from "@/backend/rate-limit";
import { clientIp } from "@/backend/client-ip";
import { publicWebAuthnError } from "@/backend/webauthn-errors";
import { getMemberRegistrationOptions } from "@/backend/webauthn";
import { getStaffContext, hasBranchAccess } from "@/backend/auth-guard";
import { getGymSubscriptionLifecycle } from "@/backend/entitlements";
import { getMemberSessionId } from "@/backend/member-auth";

export async function POST(req: NextRequest) {
  try {
    const staff = await getStaffContext();
    const memberSessionId = await getMemberSessionId();
    const body = await readJsonRequest(req, 32_768);
    if (!body.ok) return NextResponse.json({ error: body.error }, { status: body.status });
    const parsed = WebAuthnRegisterOptionsBody.safeParse(body.value);
    if (!parsed.success) return NextResponse.json({ error: "Invalid request." }, { status: 400 });
    const memberId = parsed.data.memberId;
    const gymId = staff?.activeGymId || parsed.data.gymId || "";

    if (!gymId) {
      return NextResponse.json({ error: "gymId and memberId are required." }, { status: 400 });
    }
    return await inGymCompany(gymId, async () => {
    const lifecycle = await getGymSubscriptionLifecycle(gymId);
    if (lifecycle.status === "SUSPENDED" || lifecycle.status === "NOT_FOUND") {
      return NextResponse.json({ error: "SUBSCRIPTION_SUSPENDED" }, { status: 403, headers: { "Cache-Control": "no-store" } });
    }

    // Verify authorization: must be either authenticated staff for this gym OR the member themselves
    const isAuthorizedStaff = staff && !staff.mustChangePassword && (staff.activeGymId === gymId || (await hasBranchAccess(staff, gymId)));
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
    });
  } catch (err) {
    return NextResponse.json(
      { error: publicWebAuthnError(err, "Failed to generate registration options.") },
      { status: 400 }
    );
  }
}
