import { prisma } from "@/lib/prisma";
import { istStartOfDay, istAddDays } from "@/lib/ist-date";
import { getGymSetting } from "@/lib/gym-settings";

export interface MoneyLostSummary {
  unpaidTotal: number;
  unpaidCount: number;
  expiringSoonTotal: number;
  expiringSoonCount: number;
  absentTotal: number;
  absentCount: number;
  totalAtRisk: number;
}

export interface AbsentMemberRow {
  memberId: string;
  membershipId: string;
  fullName: string;
  phoneNumber: string;
  joinedAt: Date;
  fee: number;
  startDate: Date;
  endDate: Date;
  planName: string | null;
  lastCheckIn: Date | null;
  daysAbsent: number;
  lastFollowedUpAt: Date | null;
  lastFollowUpNotes: string | null;
  lastFollowUpOutcome: string | null;
  lastFollowUpStaff: string | null;
}

export interface DormantMemberRow {
  memberId: string;
  membershipId: string;
  fullName: string;
  phoneNumber: string;
  joinedAt: Date;
  fee: number;
  startDate: Date;
  endDate: Date;
  planName: string | null;
  daysSinceExpiry: number;
  lastFollowedUpAt: Date | null;
  lastFollowUpNotes: string | null;
  lastFollowUpOutcome: string | null;
  lastFollowUpStaff: string | null;
}

export type DormantBucket = "30" | "60" | "90" | "all";

export interface RetentionTemplates {
  absence_en: string;
  absence_ta: string;
  absence_tanglish: string;
  winback: string;
}

export const DEFAULT_TEMPLATES = {
  absence_en:
    "Hi {name}, we noticed you haven't been to {gym_name} in {days} days! Everything okay? We're here to help you stay on track with your fitness goals.",
  absence_ta:
    "வணக்கம் {name}, நீங்கள் {gym_name}-க்கு வந்து {days} நாட்கள் ஆகிவிட்டது! உடற்பயிற்சியை மீண்டும் தொடங்க வாருங்கள்.",
  absence_tanglish:
    "Hi {name}! Romba naala {gym_name}-la aalaye kaanom ({days} days aachu)! Enna aachu? Workout-ah miss pannadheenga, let's get back on track!",
  winback:
    "Hi {name}, we miss having you at {gym_name}! Your membership expired {days} days ago. We'd love to welcome you back with an exclusive renewal offer. Let us know when you can drop by!",
} as const;

/**
 * Live Money-Lost Meter SQL Aggregation (finance.view only).
 * Calculates real INR at risk:
 * 1. Overdue unpaid / partially-paid balances
 * 2. Active memberships expiring within 7 days
 * 3. Revenue represented by active members absent 3+ days
 */
export async function getMoneyLostSummary(gymId: string): Promise<MoneyLostSummary> {
  const now = new Date();
  const today = istStartOfDay(now);
  const in7Days = istAddDays(today, 7);
  const threeDaysAgo = istAddDays(today, -3);

  const [unpaidResult, expiringResult, absentResult] = await Promise.all([
    // 1. Overdue unpaid balances
    prisma.$queryRaw<{ unpaidTotal: number; unpaidCount: number }[]>`
      SELECT
        COALESCE(SUM(
          GREATEST(0, (m.fee + COALESCE(m."admissionFee", 0) - COALESCE(m.discount, 0)) - COALESCE(alloc.paid, 0))
        ), 0)::float AS "unpaidTotal",
        COUNT(*)::int AS "unpaidCount"
      FROM "Membership" m
      LEFT JOIN (
        SELECT
          pa."membershipId",
          SUM(pa.amount) AS paid
        FROM "PaymentAllocation" pa
        JOIN "Payment" p ON p.id = pa."paymentId"
        WHERE p."isReversed" = false AND p."gymId" = ${gymId}
        GROUP BY pa."membershipId"
      ) alloc ON alloc."membershipId" = m.id
      WHERE m."gymId" = ${gymId}
        AND (m.fee + COALESCE(m."admissionFee", 0) - COALESCE(m.discount, 0)) - COALESCE(alloc.paid, 0) > 0`,

    // 2. Memberships expiring within 7 days
    prisma.$queryRaw<{ expiringSoonTotal: number; expiringSoonCount: number }[]>`
      SELECT
        COALESCE(SUM(m.fee), 0)::float AS "expiringSoonTotal",
        COUNT(*)::int AS "expiringSoonCount"
      FROM "Membership" m
      JOIN "Member" mem ON mem.id = m."memberId"
      WHERE m."gymId" = ${gymId}
        AND mem."isArchived" = false
        AND m."endDate" >= ${today}
        AND m."endDate" <= ${in7Days}`,

    // 3. Active members absent 3+ days
    prisma.$queryRaw<{ absentTotal: number; absentCount: number }[]>`
      WITH active_members AS (
        SELECT DISTINCT ON (m."memberId")
          m."memberId",
          m.fee,
          m."startDate"
        FROM "Membership" m
        JOIN "Member" mem ON mem.id = m."memberId"
        WHERE m."gymId" = ${gymId}
          AND mem."isArchived" = false
          AND m."endDate" >= ${today}
          AND m."startDate" <= ${today}
          AND NOT EXISTS (
            SELECT 1 FROM "MembershipFreeze" mf
            WHERE mf."membershipId" = m.id
              AND mf."status" = 'ACTIVE'
              AND mf."startDate" <= ${today}
              AND mf."endDate" >= ${today}
          )
        ORDER BY m."memberId", m."endDate" DESC
      ),
      last_punches AS (
        SELECT
          "memberId",
          MAX("checkIn") AS "lastCheckIn"
        FROM "Attendance"
        WHERE "gymId" = ${gymId}
          AND "verifiedStatus" = 'ALLOWED'
          AND "punchDirection" = 'IN'
        GROUP BY "memberId"
      )
      SELECT
        COALESCE(SUM(am.fee), 0)::float AS "absentTotal",
        COUNT(*)::int AS "absentCount"
      FROM active_members am
      LEFT JOIN last_punches lp ON lp."memberId" = am."memberId"
      -- A member who has never checked in only counts once their membership has run 3+ days.
      WHERE COALESCE(lp."lastCheckIn", am."startDate") < ${threeDaysAgo}`,
  ]);

  const unpaidTotal = unpaidResult[0]?.unpaidTotal ?? 0;
  const unpaidCount = unpaidResult[0]?.unpaidCount ?? 0;
  const expiringSoonTotal = expiringResult[0]?.expiringSoonTotal ?? 0;
  const expiringSoonCount = expiringResult[0]?.expiringSoonCount ?? 0;
  const absentTotal = absentResult[0]?.absentTotal ?? 0;
  const absentCount = absentResult[0]?.absentCount ?? 0;

  const totalAtRisk = Math.round((unpaidTotal + expiringSoonTotal + absentTotal) * 100) / 100;

  return {
    unpaidTotal: Math.round(unpaidTotal * 100) / 100,
    unpaidCount,
    expiringSoonTotal: Math.round(expiringSoonTotal * 100) / 100,
    expiringSoonCount,
    absentTotal: Math.round(absentTotal * 100) / 100,
    absentCount,
    totalAtRisk,
  };
}

/**
 * 3-Day Absence Radar query.
 * Lists active members whose last ALLOWED IN punch was >= 3 days ago, or who never attended since joining.
 */
export async function getAbsentActiveMembers(
  gymId: string,
  options: { page?: number; pageSize?: number } = {}
): Promise<{ rows: AbsentMemberRow[]; totalCount: number; totalPages: number; page: number; pageSize: number }> {
  const page = Math.max(1, options.page ?? 1);
  const pageSize = Math.min(Math.max(1, options.pageSize ?? 50), 100);
  const skip = (page - 1) * pageSize;

  const now = new Date();
  const today = istStartOfDay(now);
  const threeDaysAgo = istAddDays(today, -3);

  const rawRows = await prisma.$queryRaw<
    Array<{
      memberId: string;
      membershipId: string;
      fullName: string;
      phoneNumber: string;
      joinedAt: Date;
      fee: number;
      startDate: Date;
      endDate: Date;
      planName: string | null;
      lastCheckIn: Date | null;
      lastFollowedUpAt: Date | null;
      lastFollowUpNotes: string | null;
      lastFollowUpOutcome: string | null;
      lastFollowUpStaff: string | null;
      fullCount: number;
    }>
  >`
    WITH active_members AS (
      SELECT DISTINCT ON (m."memberId")
        m."memberId",
        m.id AS "membershipId",
        m.fee,
        m."startDate",
        m."endDate",
        p.name AS "planName",
        mem."fullName",
        mem."phoneNumber",
        mem."createdAt" AS "joinedAt"
      FROM "Membership" m
      JOIN "Member" mem ON mem.id = m."memberId"
      LEFT JOIN "MembershipPlan" p ON p.id = m."planId"
      WHERE m."gymId" = ${gymId}
        AND mem."isArchived" = false
        AND m."endDate" >= ${today}
        AND m."startDate" <= ${today}
        AND NOT EXISTS (
          SELECT 1 FROM "MembershipFreeze" mf
          WHERE mf."membershipId" = m.id
            AND mf."status" = 'ACTIVE'
            AND mf."startDate" <= ${today}
            AND mf."endDate" >= ${today}
        )
      ORDER BY m."memberId", m."endDate" DESC
    ),
    last_punches AS (
      SELECT
        "memberId",
        MAX("checkIn") AS "lastCheckIn"
      FROM "Attendance"
      WHERE "gymId" = ${gymId}
        AND "verifiedStatus" = 'ALLOWED'
        AND "punchDirection" = 'IN'
      GROUP BY "memberId"
    ),
    last_followups AS (
      SELECT DISTINCT ON ("memberId")
        "memberId",
        "followedUpAt",
        "notes",
        "outcome",
        "channel",
        u.name AS "staffName"
      FROM "RetentionFollowUp" rf
      JOIN "User" u ON u.id = rf."userId"
      WHERE rf."gymId" = ${gymId} AND rf."type" = 'ABSENCE'
      ORDER BY "memberId", "followedUpAt" DESC
    )
    SELECT
      am."memberId",
      am."membershipId",
      am."fullName",
      am."phoneNumber",
      am."joinedAt",
      am."fee",
      am."startDate",
      am."endDate",
      am."planName",
      lp."lastCheckIn",
      lf."followedUpAt" AS "lastFollowedUpAt",
      lf."notes" AS "lastFollowUpNotes",
      lf."outcome" AS "lastFollowUpOutcome",
      lf."staffName" AS "lastFollowUpStaff",
      COUNT(*) OVER()::int AS "fullCount"
    FROM active_members am
    LEFT JOIN last_punches lp ON lp."memberId" = am."memberId"
    LEFT JOIN last_followups lf ON lf."memberId" = am."memberId"
    -- A member who has never checked in only counts once their membership has run 3+ days.
    WHERE COALESCE(lp."lastCheckIn", am."startDate") < ${threeDaysAgo}
    ORDER BY lp."lastCheckIn" ASC NULLS FIRST
    LIMIT ${pageSize} OFFSET ${skip}`;

  const totalCount = rawRows[0]?.fullCount ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));

  const rows: AbsentMemberRow[] = rawRows.map((r) => {
    let daysAbsent: number;
    if (r.lastCheckIn) {
      daysAbsent = Math.max(0, Math.floor((now.getTime() - r.lastCheckIn.getTime()) / (1000 * 60 * 60 * 24)));
    } else {
      daysAbsent = Math.max(0, Math.floor((now.getTime() - r.startDate.getTime()) / (1000 * 60 * 60 * 24)));
    }

    return {
      memberId: r.memberId,
      membershipId: r.membershipId,
      fullName: r.fullName,
      phoneNumber: r.phoneNumber,
      joinedAt: r.joinedAt,
      fee: r.fee,
      startDate: r.startDate,
      endDate: r.endDate,
      planName: r.planName,
      lastCheckIn: r.lastCheckIn,
      daysAbsent,
      lastFollowedUpAt: r.lastFollowedUpAt,
      lastFollowUpNotes: r.lastFollowUpNotes,
      lastFollowUpOutcome: r.lastFollowUpOutcome,
      lastFollowUpStaff: r.lastFollowUpStaff,
    };
  });

  return { rows, totalCount, totalPages, page, pageSize };
}

/**
 * Dormant Ex-Member Win-Back Queue query.
 * Lists members whose most recent membership expired without renewal, bucketed by 30, 60, or 90 days.
 */
export async function getDormantMembers(
  gymId: string,
  options: { bucket?: DormantBucket; page?: number; pageSize?: number } = {}
): Promise<{ rows: DormantMemberRow[]; totalCount: number; totalPages: number; page: number; pageSize: number }> {
  const bucket = options.bucket ?? "all";
  const page = Math.max(1, options.page ?? 1);
  const pageSize = Math.min(Math.max(1, options.pageSize ?? 50), 100);
  const skip = (page - 1) * pageSize;

  const now = new Date();
  const today = istStartOfDay(now);

  let minDays = 15;
  let maxDays = 365;

  if (bucket === "30") {
    minDays = 15;
    maxDays = 45;
  } else if (bucket === "60") {
    minDays = 46;
    maxDays = 75;
  } else if (bucket === "90") {
    minDays = 76;
    maxDays = 105;
  }

  const minExpiry = istAddDays(today, -maxDays);
  const maxExpiry = istAddDays(today, -minDays);

  const rawRows = await prisma.$queryRaw<
    Array<{
      memberId: string;
      membershipId: string;
      fullName: string;
      phoneNumber: string;
      joinedAt: Date;
      fee: number;
      startDate: Date;
      endDate: Date;
      planName: string | null;
      lastFollowedUpAt: Date | null;
      lastFollowUpNotes: string | null;
      lastFollowUpOutcome: string | null;
      lastFollowUpStaff: string | null;
      fullCount: number;
    }>
  >`
    WITH latest_membership AS (
      SELECT DISTINCT ON (m."memberId")
        m."memberId",
        m.id AS "membershipId",
        m.fee,
        m."startDate",
        m."endDate",
        p.name AS "planName",
        mem."fullName",
        mem."phoneNumber",
        mem."createdAt" AS "joinedAt"
      FROM "Membership" m
      JOIN "Member" mem ON mem.id = m."memberId"
      LEFT JOIN "MembershipPlan" p ON p.id = m."planId"
      WHERE m."gymId" = ${gymId}
        AND mem."isArchived" = false
      ORDER BY m."memberId", m."endDate" DESC
    ),
    last_followups AS (
      SELECT DISTINCT ON ("memberId")
        "memberId",
        "followedUpAt",
        "notes",
        "outcome",
        "channel",
        u.name AS "staffName"
      FROM "RetentionFollowUp" rf
      JOIN "User" u ON u.id = rf."userId"
      WHERE rf."gymId" = ${gymId} AND rf."type" LIKE 'WINBACK%'
      ORDER BY "memberId", "followedUpAt" DESC
    )
    SELECT
      lm."memberId",
      lm."membershipId",
      lm."fullName",
      lm."phoneNumber",
      lm."joinedAt",
      lm."fee",
      lm."startDate",
      lm."endDate",
      lm."planName",
      lf."followedUpAt" AS "lastFollowedUpAt",
      lf."notes" AS "lastFollowUpNotes",
      lf."outcome" AS "lastFollowUpOutcome",
      lf."staffName" AS "lastFollowUpStaff",
      COUNT(*) OVER()::int AS "fullCount"
    FROM latest_membership lm
    LEFT JOIN last_followups lf ON lf."memberId" = lm."memberId"
    WHERE lm."endDate" < ${today}
      AND lm."endDate" >= ${minExpiry}
      AND lm."endDate" <= ${maxExpiry}
    ORDER BY lm."endDate" DESC
    LIMIT ${pageSize} OFFSET ${skip}`;

  const totalCount = rawRows[0]?.fullCount ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));

  const rows: DormantMemberRow[] = rawRows.map((r) => {
    const daysSinceExpiry = Math.max(1, Math.floor((today.getTime() - r.endDate.getTime()) / (1000 * 60 * 60 * 24)));
    return {
      memberId: r.memberId,
      membershipId: r.membershipId,
      fullName: r.fullName,
      phoneNumber: r.phoneNumber,
      joinedAt: r.joinedAt,
      fee: r.fee,
      startDate: r.startDate,
      endDate: r.endDate,
      planName: r.planName,
      daysSinceExpiry,
      lastFollowedUpAt: r.lastFollowedUpAt,
      lastFollowUpNotes: r.lastFollowUpNotes,
      lastFollowUpOutcome: r.lastFollowUpOutcome,
      lastFollowUpStaff: r.lastFollowUpStaff,
    };
  });

  return { rows, totalCount, totalPages, page, pageSize };
}

/**
 * Builds pre-filled WhatsApp wa.me link without any external API calls.
 */
export function buildWhatsAppLink(
  phone: string,
  templateText: string,
  params: { name: string; gymName?: string; gym_name?: string; days?: number | string }
): string | null {
  if (!phone || typeof phone !== "string") return null;
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 10) return null;
  const national = digits.length === 10 ? `91${digits}` : digits.startsWith("91") ? digits : `91${digits}`;
  const gymName = params.gymName || params.gym_name || "";

  const filled = templateText
    .replace(/\{name\}/g, params.name)
    .replace(/\{gym_name\}/g, gymName)
    .replace(/\{days\}/g, String(params.days ?? ""));

  return `https://wa.me/${national}?text=${encodeURIComponent(filled)}`;
}

/**
 * Retrieves the gym's configured WhatsApp templates, falling back to clean defaults.
 */
export async function getRetentionTemplates(gymId: string): Promise<RetentionTemplates> {
  const [en, ta, tanglish, winback] = await Promise.all([
    getGymSetting(gymId, "retention_template_absence_en"),
    getGymSetting(gymId, "retention_template_absence_ta"),
    getGymSetting(gymId, "retention_template_absence_tanglish"),
    getGymSetting(gymId, "retention_template_winback"),
  ]);

  return {
    absence_en: en?.trim() || DEFAULT_TEMPLATES.absence_en,
    absence_ta: ta?.trim() || DEFAULT_TEMPLATES.absence_ta,
    absence_tanglish: tanglish?.trim() || DEFAULT_TEMPLATES.absence_tanglish,
    winback: winback?.trim() || DEFAULT_TEMPLATES.winback,
  };
}

export interface GoogleReviewMemberRow {
  memberId: string;
  memberDbId: string;
  fullName: string;
  phoneNumber: string;
  daysActive: number;
  planName: string | null;
  renewalCount: number;
}

export async function getReadyForGoogleReviewMembers(
  gymId: string,
  page: number = 1,
  pageSize: number = 50
): Promise<{ rows: GoogleReviewMemberRow[]; totalCount: number; page: number; pageSize: number }> {
  const take = Math.min(Math.max(pageSize, 1), 100);
  const skip = (Math.max(page, 1) - 1) * take;
  const now = new Date();
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

  const whereClause = {
    gymId,
    isArchived: false,
    memberships: {
      some: {
        gymId,
        endDate: { gte: now },
      },
    },
    retentionFollowUps: {
      none: {
        gymId,
        type: "GOOGLE_REVIEW",
      },
    },
    OR: [
      { createdAt: { lte: thirtyDaysAgo } },
      { memberships: { some: { gymId, startDate: { lte: thirtyDaysAgo } } } },
    ],
  };

  const [totalCount, members] = await Promise.all([
    prisma.member.count({ where: whereClause }),
    prisma.member.findMany({
      where: whereClause,
      select: {
        id: true,
        memberId: true,
        fullName: true,
        phoneNumber: true,
        createdAt: true,
        _count: {
          select: { memberships: true },
        },
        memberships: {
          where: { gymId, endDate: { gte: now } },
          select: {
            startDate: true,
            plan: { select: { name: true } },
          },
          orderBy: { endDate: "desc" },
          take: 1,
        },
      },
      orderBy: { createdAt: "asc" },
      skip,
      take,
    }),
  ]);

  const rows: GoogleReviewMemberRow[] = members.map((m) => {
    const activeMs = m.memberships[0];
    const startDate = activeMs?.startDate ?? m.createdAt;
    const daysActive = Math.max(0, Math.floor((now.getTime() - startDate.getTime()) / (24 * 60 * 60 * 1000)));
    const totalMemberships = m._count.memberships;
    const renewalCount = totalMemberships > 1 ? totalMemberships - 1 : 0;
    return {
      memberId: m.memberId,
      memberDbId: m.id,
      fullName: m.fullName,
      phoneNumber: m.phoneNumber,
      daysActive,
      planName: activeMs?.plan?.name ?? "Active",
      renewalCount,
    };
  });

  return { rows, totalCount, page, pageSize: take };
}

export function buildGoogleReviewWhatsAppLink(
  phone: string,
  memberName: string,
  gymName: string,
  googleReviewUrl: string
): string | null {
  if (!phone || typeof phone !== "string") return null;
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 10) return null;
  const national = digits.length === 10 ? `91${digits}` : digits.startsWith("91") ? digits : `91${digits}`;
  const first = memberName.split(/\s+/)[0] ?? memberName;
  const text = `Hi ${first}, thank you for training with us at ${gymName}! If you are enjoying your fitness journey with us, we'd appreciate your 5-star review on Google: ${googleReviewUrl} ⭐ Thank you for supporting our gym family!`;
  return `https://wa.me/${national}?text=${encodeURIComponent(text)}`;
}
