import { prisma } from "@/backend/prisma";
import { evaluateAccess, initials, isCheckInType, isVerifiedStatus, type CheckInType, type VerifiedStatus } from "@/shared/access";
import { accessMemberInclude } from "@/backend/devices";
import { kioskCheckinUrl, kioskQrToken } from "@/backend/kiosk";
import { slotAccessOptions } from "@/backend/slot-access";

export type KioskBadge = "ACTIVE" | "EXPIRING" | "DENIED";

export interface KioskEvent {
  id: string;
  firstName: string;
  initials: string;
  at: string;
  checkInType: CheckInType;
  verifiedStatus: VerifiedStatus;
  badge: KioskBadge;
  planName: string | null;
  daysLeft: number | null;
}

export interface KioskFeed {
  serverTime: number;
  qr: { url: string; expiresAt: number };
  events: KioskEvent[];
}

/** Latest gate events (check-ins and denials) for the reception screen. */
export async function getKioskFeed(gymId: string, baseUrl: string, limit = 5): Promise<KioskFeed> {
  const now = new Date();
  const rows = await prisma.attendance.findMany({
    where: { gymId, punchDirection: "IN" },
    orderBy: { checkIn: "desc" },
    take: limit,
    select: {
      id: true,
      checkIn: true,
      checkInType: true,
      verifiedStatus: true,
      member: { select: { fullName: true, isArchived: true, accessStatus: true, ...accessMemberInclude } },
    },
  });
  const slotOptions = await slotAccessOptions(gymId);

  const events: KioskEvent[] = rows.map((r) => {
    const verifiedStatus: VerifiedStatus = isVerifiedStatus(r.verifiedStatus) ? r.verifiedStatus : "ALLOWED";
    const decision = evaluateAccess(r.member, now, slotOptions);
    const badge: KioskBadge =
      verifiedStatus !== "ALLOWED" ? "DENIED" : decision.allowed && decision.expiringSoon ? "EXPIRING" : "ACTIVE";
    return {
      id: r.id,
      firstName: r.member.fullName.split(/\s+/)[0] ?? r.member.fullName,
      initials: initials(r.member.fullName),
      at: r.checkIn.toISOString(),
      checkInType: isCheckInType(r.checkInType) ? r.checkInType : "MANUAL",
      verifiedStatus,
      badge,
      planName: decision.membership?.plan?.name ?? null,
      daysLeft: decision.daysLeft,
    };
  });

  const { token, expiresAt } = kioskQrToken(gymId, now.getTime());
  return { serverTime: now.getTime(), qr: { url: kioskCheckinUrl(baseUrl, gymId, token), expiresAt }, events };
}
