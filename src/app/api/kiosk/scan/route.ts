import { log } from "@/backend/logger";
import { after, NextResponse, type NextRequest } from "next/server";
import { KioskScanBody, readJsonRequest } from "@/backend/route-schemas";
import { prisma } from "@/backend/prisma";
import { VERIFIED_STATUS_LABELS } from "@/shared/access";
import { requestIp, syncMemberAccessSafely } from "@/backend/devices";
import { canCheckInAt, findMemberForCheckin } from "@/backend/roaming";
import { getMemberSessionId } from "@/backend/member-auth";
import { accessMemberInclude } from "@/backend/devices";
import { verifyScanSession } from "@/backend/kiosk";
import { recordGatePunch } from "@/backend/punch";
import { hitRateLimit } from "@/backend/rate-limit";
import { hitPlanRateLimit } from "@/backend/plan-rules";
import { getGymSubscriptionLifecycle } from "@/backend/entitlements";
import { inGymCompany } from "@/backend/tenancy/registry";

export const dynamic = "force-dynamic";

/**
 * Public kiosk check-in: the member scanned the rotating reception QR,
 * which issued a short-lived signed session, and now submits their
 * Member ID or mobile number.
 */

const bodySchema = KioskScanBody;

const TOO_MANY = () => NextResponse.json({ ok: false, error: "Too many attempts. Please wait a minute." }, { status: 429 });

export async function POST(req: NextRequest) {
  // Shared (Postgres) throttle against member enumeration, keyed on the
  // trusted-proxy client IP — a forged X-Forwarded-For cannot reset it.
  const ip = requestIp(req.headers);
  // Coarse flood guard only: members at one gym share its Wi-Fi IP, so the real
  // per-network limit is the gym's plan rule (checked once the session names the gym).
  if (ip && (await hitRateLimit(`kiosk:ip:${ip}`, 600, 60_000)).limited) return TOO_MANY();

  const body = await readJsonRequest(req, 4_096);
  if (!body.ok) return NextResponse.json({ ok: false, error: body.error }, { status: body.status });
  const parsed = bodySchema.safeParse(body.value);
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: "Enter your Member ID or mobile number." }, { status: 400 });
  }

  const gymId = verifyScanSession(parsed.data.session);
  if (!gymId) {
    return NextResponse.json(
      { ok: false, error: "This check-in link has expired. Scan the QR at the reception screen again." },
      { status: 401 },
    );
  }
  return inGymCompany(gymId, async () => {
  const lifecycle = await getGymSubscriptionLifecycle(gymId);
  if (lifecycle.status === "SUSPENDED" || lifecycle.status === "NOT_FOUND") return NextResponse.json({ ok: false, error: "SUBSCRIPTION_SUSPENDED" }, { status: 403, headers: { "Cache-Control": "no-store" } });
  if ((await hitPlanRateLimit(gymId, "kioskScansPerMinute", ip ?? "unknown")).limited) return TOO_MANY();

  try {
    let member: Awaited<ReturnType<typeof findMemberForCheckin>>;
    if (parsed.data.asMember) {
      const memberId = await getMemberSessionId();
      if (!memberId) return NextResponse.json({ ok: false, error: "Sign in to the member app first." }, { status: 401 });
      const m = await prisma.member.findUnique({ where: { id: memberId }, include: accessMemberInclude });
      member = m && !m.isArchived && (await canCheckInAt(m, gymId)) ? m : null;
      if (!member) return NextResponse.json({ ok: false, error: "Your membership is not valid at this branch." }, { status: 403 });
    } else {
      member = await findMemberForCheckin(gymId, parsed.data.identifier!);
    }
    if (member === "ambiguous") {
      return NextResponse.json({ ok: false, error: "Several members share this number — use your Member ID." }, { status: 409 });
    }
    if (!member) {
      return NextResponse.json({ ok: false, error: "No member found. Check your Member ID or mobile number." }, { status: 404 });
    }

    // Each 3-minute scan session admits exactly one gate event, claimed atomically in PostgreSQL.
    // Claimed only now: a typo, a shared number or a signed-out member pass gets an answer the
    // member can act on, and retrying on the same link must still work.
    const sessionClaim = await hitRateLimit(`kiosk:session:${parsed.data.session.slice(-43)}`, 1, 5 * 60_000);
    if (sessionClaim.limited) {
      return NextResponse.json(
        { ok: false, error: "This check-in link has already been used. Scan the QR at the reception screen again." },
        { status: 401 },
      );
    }

    const result = await recordGatePunch({
      gymId,
      member,
      at: new Date(),
      direction: "AUTO",
      checkInType: "KIOSK_QR",
      deviceSerial: "KIOSK",
      externalId: null,
    });

    if (result.outcome === "DENIED") {
      after(() => syncMemberAccessSafely(member.id));
    }

    const firstName = member.fullName.split(/\s+/)[0] ?? member.fullName;
    return NextResponse.json({
      ok: true,
      outcome: result.outcome,
      firstName,
      allowed: result.outcome !== "DENIED",
      status: result.verifiedStatus,
      reason: result.verifiedStatus && result.verifiedStatus !== "ALLOWED" ? VERIFIED_STATUS_LABELS[result.verifiedStatus] : null,
      planName: result.decision?.membership?.plan?.name ?? null,
      daysLeft: result.decision?.daysLeft ?? null,
    });
  } catch (err) {
    log.error("api.kiosk.scan", "failed", err);
    return NextResponse.json({ ok: false, error: "Check-in failed. Please try again or ask the front desk." }, { status: 500 });
  }
  });
}
