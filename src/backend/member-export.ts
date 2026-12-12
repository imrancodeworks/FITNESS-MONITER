import { istEndOfDay, istStartOfDay } from "@/shared/ist-date";
import { membershipBalance } from "@/shared/payments";
import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@/backend/prisma";
import { writeAudit } from "@/backend/audit";
import { sanitizeSpreadsheetCell } from "@/backend/member-import";
import { formatIst } from "@/shared/ist-date";

export const MEMBER_EXPORT_BATCH_SIZE = 250;
export const MEMBER_EXPORT_MAX_ROWS = 20_000;
type Db = PrismaClient | Prisma.TransactionClient;

export function memberCsvCell(value: unknown): string {
  const safe = sanitizeSpreadsheetCell(value == null ? "" : String(value));
  return `"${safe.replace(/"/g, '""')}"`;
}

export async function getMemberExportBatch(gymId: string, lastId?: string, today = new Date(), db: Db = prisma, take = MEMBER_EXPORT_BATCH_SIZE) {
  return db.member.findMany({
    where: { gymId, isArchived: false },
    ...(lastId ? { cursor: { id: lastId }, skip: 1 } : {}),
    orderBy: { id: "asc" }, take: Math.max(1, Math.min(take, MEMBER_EXPORT_BATCH_SIZE)),
    select: { id: true, memberId: true, fullName: true, phoneNumber: true, memberships: {
      orderBy: { endDate: "desc" }, take: 60,
      select: { startDate: true, endDate: true, fee: true, admissionFee: true, discount: true, allocations: { where: { payment: { isReversed: false } }, select: { amount: true } } },
    } },
  });
}

export function memberExportLine(member: Awaited<ReturnType<typeof getMemberExportBatch>>[number]): string {
  const today = new Date();
  const active = member.memberships.find((m) => istStartOfDay(m.startDate) <= today && today <= istEndOfDay(m.endDate));
  // Everything still owed, including older plans, so the download agrees with the Unpaid screens.
  const balance = member.memberships.reduce((sum, m) => sum + Math.max(0, membershipBalance(m).balance), 0);
  return [member.memberId, member.fullName, member.phoneNumber, active ? formatIst(active.endDate, "yyyy-MM-dd") : "", balance.toFixed(2)].map(memberCsvCell).join(",");
}

export async function recordMemberExportAudit(db: Db, gymId: string, actor: { userId: string; role: string }) {
  return writeAudit(db, { gymId, action: "MEMBERS_EXPORTED", actor, entity: "Member", details: { format: "csv", rowLimit: MEMBER_EXPORT_MAX_ROWS } });
}
