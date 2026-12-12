import { inGymCompany } from "@/backend/tenancy/registry";
import { NextRequest, NextResponse } from "next/server";
import { readJsonRequest, WebAuthnRegisterVerifyBody } from "@/backend/route-schemas";
import { guardFeatureForApi } from "@/backend/feature-flags";
import { hitRateLimit } from "@/backend/rate-limit";
import { clientIp } from "@/backend/client-ip";
import { publicWebAuthnError } from "@/backend/webauthn-errors";
import { verifyAndSaveRegistration } from "@/backend/webauthn";
import { getStaffContext, hasBranchAccess } from "@/backend/auth-guard";
import { getGymSubscriptionLifecycle } from "@/backend/entitlements";
import { getMemberSessionId } from "@/backend/member-auth";

export async function POST(req: NextRequest) {
  try {
    const staff = await getStaffContext();
    const memberSessionId = await getMemberSessionId();
    const body = await readJsonRequest(req, 32_768);
    if (!body.ok) return NextResponse.json({ error: body.error }, { status: body.status });
    const parsed = WebAuthnRegisterVerifyBody.safeParse(body.value);
    if (!parsed.success) return NextResponse.json({ error: "Invalid request." }, { status: 400 });
    const { memberId, challenge, deviceLabel } = parsed.data;
    const gymId = staff?.activeGymId || parsed.data.gymId || "";
    const response = parsed.data.response as unknown as Parameters<typeof verifyAndSaveRegistration>[3];

    if (!gymId) {
      return NextResponse.json(
        { error: "gymId, memberId, challenge, and response are required." },
        { status: 400 }
      );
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
    const rl = await hitRateLimit(`webauthn_reg_vfy:${ip}:${gymId}`, 20, 60 * 1000);
    if (rl.limited) {
      return NextResponse.json({ error: "Too many verification attempts. Please wait a moment." }, { status: 429 });
    }

    const result = await verifyAndSaveRegistration(gymId, memberId, challenge, response, deviceLabel);

    return NextResponse.json(result);
    });
  } catch (err) {
    return NextResponse.json(
      { error: publicWebAuthnError(err, "Failed to register fingerprint.") },
      { status: 400 }
    );
  }
}
