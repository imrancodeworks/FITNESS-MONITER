import { prisma } from "@/backend/prisma";
import { evaluateAccess, type AccessDecision } from "@/shared/access";
import { accessMemberInclude } from "@/backend/devices";
import { ptBalance } from "@/shared/crm";
import { istDateKey, istDayDiff } from "@/shared/time";
import { slotAccessOptions } from "@/backend/slot-access";
import { getGymSubscriptionLifecycle } from "@/backend/entitlements";
import { redirect } from "next/navigation";
import { notFound } from "next/navigation";
import { isFeatureEnabled } from "@/backend/feature-flags";

export interface StreakInfo {
  /** IST "YYYY-MM-DD" keys attended this month. */
  attendedDays: Set<string>;
  workoutsThisMonth: number;
  currentStreak: number;
  monthKey: string;
}

/** Consecutive attended days ending today (or yesterday if not yet in today). */
export function computeStreak(dayKeys: Set<string>, now: Date): number {
  const day = 24 * 60 * 60 * 1000;
  let cursor = dayKeys.has(istDateKey(now)) ? now : new Date(now.getTime() - day);
  let streak = 0;
  while (dayKeys.has(istDateKey(cursor))) {
    streak++;
    cursor = new Date(cursor.getTime() - day);
  }
  return streak;
}

export async function getMemberDashboard(memberId: string, now = new Date()) {
  const member = await prisma.member.findUnique({
    where: { id: memberId },
    include: { ...accessMemberInclude, gym: { select: { id: true, name: true, branchCode: true, upiId: true, organization: { select: { name: true } } } } },
  });
  if (!member || member.isArchived) return null;
  const lifecycle = await getGymSubscriptionLifecycle(member.gymId, now);
  if (lifecycle.status === "SUSPENDED" || lifecycle.status === "NOT_FOUND") redirect("/subscription-paused");
  if (!(await isFeatureEnabled(member.gymId, "member_app_otp"))) notFound();

  const access: AccessDecision = evaluateAccess(member, now, await slotAccessOptions(member.gymId));
  const monthKey = istDateKey(now).slice(0, 7);
  const lookback = new Date(now.getTime() - 62 * 24 * 60 * 60 * 1000);

  const [visits, ptPackages, payments] = await Promise.all([
    prisma.attendance.findMany({
      where: { memberId, verifiedStatus: "ALLOWED", punchDirection: "IN", checkIn: { gte: lookback } },
      select: { date: true, checkIn: true },
    }),
    prisma.personalTrainingSession.findMany({
      where: { memberId, status: "ACTIVE" },
      orderBy: { endDate: "asc" },
      include: {
        trainer: { select: { name: true } },
        payments: { where: { isReversed: false }, select: { amount: true } },
        logs: { orderBy: { sessionDate: "desc" }, take: 1, select: { sessionDate: true } },
      },
    }),
    prisma.payment.findMany({
      where: { memberId, isReversed: false },
      orderBy: { date: "desc" },
      take: 8,
      select: { id: true, amount: true, date: true, ptPackageId: true },
    }),
  ]);

  // Visit day keys in IST (punches may cross midnight relative to server time).
  const allDays = new Set(visits.map((v) => istDateKey(v.checkIn)));
  const attendedDays = new Set([...allDays].filter((d) => d.startsWith(monthKey)));
  const streak: StreakInfo = {
    attendedDays,
    workoutsThisMonth: attendedDays.size,
    currentStreak: computeStreak(allDays, now),
    monthKey,
  };

  const latest = member.memberships[0] ?? null; // ordered by endDate desc
  const daysLeft = latest ? istDayDiff(now, latest.endDate) : null;

  return {
    member,
    access,
    streak,
    latestMembership: latest,
    daysLeft,
    pt: ptPackages.map((p) => ({
      id: p.id,
      trainerName: p.trainer.name,
      total: p.totalSessions,
      completed: p.completedSessions,
      remaining: p.totalSessions - p.completedSessions,
      endDate: p.endDate,
      lastSession: p.logs[0]?.sessionDate ?? null,
      balance: ptBalance(p.packageFee, p.payments).balance,
    })),
    payments,
  };
}

export type MemberDashboard = NonNullable<Awaited<ReturnType<typeof getMemberDashboard>>>;
