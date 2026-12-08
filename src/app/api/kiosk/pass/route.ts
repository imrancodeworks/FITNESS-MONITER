import { log } from "@/lib/logger";
import { after, NextResponse, type NextRequest } from "next/server";
import { KioskPassBody, readJsonRequest } from "@/lib/route-schemas";
import { prisma } from "@/lib/prisma";
import { staffForRoute } from "@/lib/auth-guard";
import { getCurrentGym } from "@/lib/gym";
import { VERIFIED_STATUS_LABELS } from "@/lib/access";
import { accessMemberInclude, syncMemberAccessSafely } from "@/lib/devices";
import { verifyMemberPass } from "@/lib/member-auth";
import { recordGatePunch } from "@/lib/punch";
import { canCheckInAt } from "@/lib/roaming";

export const dynamic = "force-dynamic";

const bodySchema = KioskPassBody;

/**
 * Reception kiosk scans a member's rotating app pass (camera) → check-in at
 * the kiosk's branch. Roaming members of sibling branches are accepted.
 */
export async function POST(req: NextRequest) {
  const auth = await staffForRoute("desk.operate");
  if (!auth.ok) return auth.response;

  const body = await readJsonRequest(req, 4_096);
  if (!body.ok) return NextResponse.json({ ok: false, error: body.error }, { status: body.status });
  const parsed = bodySchema.safeParse(body.value);
  if (!parsed.success) return NextResponse.json({ ok: false, error: "Invalid pass" }, { status: 400 });

  let memberId: string | null;
  try {
    memberId = verifyMemberPass(parsed.data.pass);
  } catch {
    memberId = null;
  }
  if (!memberId) {
    return NextResponse.json({ ok: false, error: "Pass expired or invalid — ask the member to reopen their app." }, { status: 401 });
  }

  try {
    const gym = await getCurrentGym();
    const member = await prisma.member.findUnique({ where: { id: memberId }, include: accessMemberInclude });
    if (!member || member.isArchived) return NextResponse.json({ ok: false, error: "Member not found." }, { status: 404 });
    if (!(await canCheckInAt(member, gym.id))) {
      return NextResponse.json({ ok: false, error: "This member's plan is not valid at this branch." }, { status: 403 });
    }

    const result = await recordGatePunch({
      gymId: gym.id,
      member,
      at: new Date(),
      direction: "AUTO",
      checkInType: "MOBILE_SCAN",
      deviceSerial: "KIOSK",
      externalId: null,
    });
    if (result.outcome === "DENIED") after(() => syncMemberAccessSafely(member.id));

    return NextResponse.json({
      ok: true,
      outcome: result.outcome,
      firstName: member.fullName.split(/\s+/)[0] ?? member.fullName,
      allowed: result.outcome !== "DENIED",
      reason: result.verifiedStatus && result.verifiedStatus !== "ALLOWED" ? VERIFIED_STATUS_LABELS[result.verifiedStatus] : null,
    });
  } catch (err) {
    log.error("api.kiosk.pass", "failed", err);
    return NextResponse.json({ ok: false, error: "Check-in failed." }, { status: 500 });
  }
}
