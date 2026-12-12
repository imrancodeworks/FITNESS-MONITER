import { Prisma } from "@prisma/client";
import { prisma } from "@/backend/prisma";
import { accessMemberInclude, type AccessMemberRecord } from "@/backend/devices";
import { normalizeIndianPhone } from "@/shared/phone";

/**
 * Multi-branch roaming. A member with `isRoamingAllowed` may check in at any
 * branch of the same organization. Lookups always try the local branch first;
 * roaming members are only considered when nothing local matches, and an
 * ambiguous roaming match (e.g. the same PIN at two branches) is rejected.
 */

export type MemberLookup = AccessMemberRecord | "ambiguous" | null;

/** Sibling branch ids (same organization), excluding `gymId`. Empty for standalone gyms. */
export async function siblingGymIds(gymId: string): Promise<string[]> {
  const gym = await prisma.gym.findUnique({ where: { id: gymId }, select: { organizationId: true } });
  if (!gym?.organizationId) return [];
  const rows = await prisma.gym.findMany({
    where: { organizationId: gym.organizationId, isActive: true, id: { not: gymId } },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

async function byIds(ids: string[]): Promise<MemberLookup> {
  if (ids.length > 1) return "ambiguous";
  if (ids.length === 0) return null;
  return prisma.member.findUnique({ where: { id: ids[0]! }, include: accessMemberInclude });
}

/** Phone (any Indian format) or member code; local branch first, then roaming members. */
export async function findMemberForCheckin(gymId: string, identifier: string): Promise<MemberLookup> {
  const phone = normalizeIndianPhone(identifier);

  const search = async (gymIds: string[], roamingOnly: boolean): Promise<MemberLookup> => {
    if (!gymIds.length) return null;
    const roaming = roamingOnly ? Prisma.sql`AND "isRoamingAllowed"` : Prisma.empty;
    if (phone) {
      // Stored numbers vary ("98765 43210", "+91-9876543210"): compare the last 10 digits.
      const rows = await prisma.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "Member"
        WHERE "gymId" IN (${Prisma.join(gymIds)}) AND NOT "isArchived" ${roaming}
          AND RIGHT(REGEXP_REPLACE("phoneNumber", '[^0-9]', '', 'g'), 10) = ${phone.national}
        LIMIT 2`;
      const found = await byIds(rows.map((r) => r.id));
      if (found) return found;
    }
    const rows = await prisma.member.findMany({
      where: {
        gymId: { in: gymIds },
        isArchived: false,
        memberId: { equals: identifier.trim(), mode: "insensitive" },
        ...(roamingOnly ? { isRoamingAllowed: true } : {}),
      },
      select: { id: true },
      take: 2,
    });
    return byIds(rows.map((r) => r.id));
  };

  const local = await search([gymId], false);
  if (local) return local;
  return search(await siblingGymIds(gymId), true);
}

/**
 * Device punches: members by PIN / card at the device's branch, plus roaming
 * members from sibling branches for PINs/cards with no local owner.
 * Returns maps keyed by PIN and by card.
 */
export async function membersForDevicePunches(
  gymId: string,
  pins: string[],
  cards: string[],
): Promise<{ byPin: Map<string, AccessMemberRecord>; byCard: Map<string, AccessMemberRecord> }> {
  const byPin = new Map<string, AccessMemberRecord>();
  const byCard = new Map<string, AccessMemberRecord>();
  if (!pins.length && !cards.length) return { byPin, byCard };

  const where = (gymIds: string[], roamingOnly: boolean, p: string[], c: string[]): Prisma.MemberWhereInput => ({
    gymId: { in: gymIds },
    ...(roamingOnly ? { isRoamingAllowed: true } : {}),
    OR: [...(p.length ? [{ biometricId: { in: p } }] : []), ...(c.length ? [{ accessCardNo: { in: c } }] : [])],
  });

  const local = await prisma.member.findMany({ where: where([gymId], false, pins, cards), include: accessMemberInclude });
  for (const m of local) {
    if (m.biometricId) byPin.set(m.biometricId, m);
    if (m.accessCardNo) byCard.set(m.accessCardNo, m);
  }

  const missingPins = pins.filter((p) => !byPin.has(p));
  const missingCards = cards.filter((c) => !byCard.has(c));
  const siblings = missingPins.length || missingCards.length ? await siblingGymIds(gymId) : [];
  if (siblings.length) {
    const roaming = await prisma.member.findMany({ where: where(siblings, true, missingPins, missingCards), include: accessMemberInclude });
    const count = (key: (m: AccessMemberRecord) => string | null, v: string) => roaming.filter((m) => key(m) === v).length;
    for (const m of roaming) {
      // Only unambiguous roaming matches are trusted.
      if (m.biometricId && missingPins.includes(m.biometricId) && count((x) => x.biometricId, m.biometricId) === 1) byPin.set(m.biometricId, m);
      if (m.accessCardNo && missingCards.includes(m.accessCardNo) && count((x) => x.accessCardNo, m.accessCardNo) === 1) byCard.set(m.accessCardNo, m);
    }
  }
  return { byPin, byCard };
}

/** Members at a gym or roaming into it — used to validate scans of member passes. */
export async function canCheckInAt(member: { gymId: string; isRoamingAllowed: boolean }, gymId: string): Promise<boolean> {
  if (member.gymId === gymId) return true;
  if (!member.isRoamingAllowed) return false;
  return (await siblingGymIds(gymId)).includes(member.gymId);
}
