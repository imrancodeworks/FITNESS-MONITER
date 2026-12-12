import { prisma } from "@/backend/prisma";
import type { Prisma } from "@prisma/client";
import { istStartOfDay, istDateKey } from "@/shared/ist-date";
import { writeAudit } from "@/backend/audit";
import type { RoleValue } from "@/shared/permissions";
import { z } from "zod";

export const cashCloseInputSchema = z.strictObject({
  countedCash: z.number().min(0, "Counted cash cannot be negative"),
  notes: z.string().max(500, "Notes cannot exceed 500 characters").optional().nullable(),
  idempotencyKey: z.string().min(8, "Invalid idempotency key"),
});

export type CashCloseInput = z.infer<typeof cashCloseInputSchema>;

export interface ShiftWindow {
  windowStart: Date;
  windowEnd: Date;
  isFirstShiftOfDay: boolean;
}

/**
 * Resolves the start and end of the current active shift window.
 * The window begins at the previous close timestamp, or 00:00:00 IST of today if no prior close exists.
 */
export async function getCurrentShiftWindow(
  gymId: string,
  db: Prisma.TransactionClient | typeof prisma = prisma
): Promise<ShiftWindow> {
  const now = new Date();
  const lastClose = await db.cashDrawerClose.findFirst({
    where: { gymId },
    orderBy: { closedAt: "desc" },
    select: { closedAt: true },
  });

  const windowStart = lastClose ? lastClose.closedAt : istStartOfDay(now);
  return {
    windowStart,
    windowEnd: now,
    isFirstShiftOfDay: !lastClose,
  };
}

/** Cash that left the drawer in the window: expenses and salaries recorded as paid in cash. */
export async function calculateShiftCashPaidOut(tx: Prisma.TransactionClient, gymId: string, windowStart: Date, windowEnd: Date): Promise<number> {
  const result = await tx.$queryRaw<{ paidOut: number }[]>`
    SELECT (
      COALESCE((SELECT SUM(e."amount") FROM "GymExpense" e
        WHERE e."gymId" = ${gymId} AND e."paymentMode" = 'CASH' AND e."isReversed" = false
          AND e."createdAt" > ${windowStart} AND e."createdAt" <= ${windowEnd}), 0)
      + COALESCE((SELECT SUM(r."totalAmount") FROM "PayrollPayment" r
        WHERE r."gymId" = ${gymId} AND r."paymentMode" = 'CASH'
          AND r."paidAt" > ${windowStart} AND r."paidAt" <= ${windowEnd}), 0)
    )::float AS "paidOut"
  `;
  return result[0]?.paidOut ?? 0;
}

/**
 * Computes exact cash collections from non-reversed CASH payments in the shift window.
 * Strictly executed in SQL without loading rows into Node memory.
 */
export async function calculateShiftExpectedCash(
  tx: Prisma.TransactionClient,
  gymId: string,
  windowStart: Date,
  windowEnd: Date
): Promise<number> {
  const result = await tx.$queryRaw<{ expectedCash: number }[]>`
    SELECT (
      COALESCE((SELECT SUM(
        CASE
          WHEN p."isSplitPayment" = true THEN COALESCE(p."splitCashAmount", 0)
          WHEN p."mode" = 'CASH' THEN p.amount
          ELSE 0
        END
      ) FROM "Payment" p
        WHERE p."gymId" = ${gymId} AND p."isReversed" = false
          AND p."createdAt" > ${windowStart} AND p."createdAt" <= ${windowEnd}), 0)
      + COALESCE((SELECT SUM(s."totalAmount") FROM "PosSale" s
        WHERE s."gymId" = ${gymId} AND s."paymentMode" = 'CASH' AND s."isReversed" = false
          AND s."soldAt" > ${windowStart} AND s."soldAt" <= ${windowEnd}), 0)
    )::float AS "expectedCash"
  `;

  return result[0]?.expectedCash ?? 0;
}

export interface RecordCashCloseResult {
  success: boolean;
  closeId: string;
  closedAt: Date;
  shiftDateIst: string;
  duplicate: boolean;
}

/**
 * Blind Cash Drawer Shift Close.
 * Front Desk enters counted cash blindly.
 * Server computes expected cash, variance, locks the record, and appends to AuditLog.
 */
export async function recordCashDrawerClose(
  gymId: string,
  userId: string,
  role: RoleValue,
  input: CashCloseInput
): Promise<RecordCashCloseResult> {
  const validated = cashCloseInputSchema.parse(input);

  return await prisma.$transaction(async (tx) => {
    // Serialize close creation per drawer. Different idempotency keys must not
    // let simultaneous requests snapshot and close the same shift window.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${gymId}, 0))::text AS "lock"`;

    // 1. Double-submit idempotency protection
    const existing = await tx.cashDrawerClose.findUnique({
      where: {
        gymId_idempotencyKey: {
          gymId,
          idempotencyKey: validated.idempotencyKey,
        },
      },
    });

    if (existing) {
      return {
        success: true,
        closeId: existing.id,
        closedAt: existing.closedAt,
        shiftDateIst: existing.shiftDateIst,
        duplicate: true,
      };
    }

    // 2. Determine shift window boundaries
    const { windowStart, windowEnd } = await getCurrentShiftWindow(gymId, tx);

    // 3. Server-side expected cash calculation
    const cashPaidOut = await calculateShiftCashPaidOut(tx, gymId, windowStart, windowEnd);
    // Negative means more was paid out than taken in: the difference came from cash kept from earlier.
    const expectedCash = Math.round(((await calculateShiftExpectedCash(tx, gymId, windowStart, windowEnd)) - cashPaidOut) * 100) / 100;
    const variance = Math.round((validated.countedCash - expectedCash) * 100) / 100;
    const shiftDateIst = istDateKey(windowEnd);

    // 4. Create immutable shift close record
    const close = await tx.cashDrawerClose.create({
      data: {
        gymId,
        closedById: userId,
        shiftDateIst,
        windowStart,
        windowEnd,
        countedCash: validated.countedCash,
        expectedCash,
        cashPaidOut,
        variance,
        notes: validated.notes?.trim() || null,
        idempotencyKey: validated.idempotencyKey,
        closedAt: windowEnd,
      },
    });

    // 5. Append-only audit record
    await writeAudit(tx, {
      gymId,
      action: "CASH_DRAWER_CLOSED",
      actor: { userId, role },
      entity: "CashDrawerClose",
      entityId: close.id,
      after: {
        shiftDateIst,
        countedCash: validated.countedCash,
        expectedCash,
        cashPaidOut,
        variance,
        notes: validated.notes?.trim() || null,
        windowStart: windowStart.toISOString(),
        windowEnd: windowEnd.toISOString(),
      },
    });

    return {
      success: true,
      closeId: close.id,
      closedAt: close.closedAt,
      shiftDateIst: close.shiftDateIst,
      duplicate: false,
    };
  });
}

export interface CashCloseHistoryRow {
  id: string;
  shiftDateIst: string;
  windowStart: Date;
  windowEnd: Date;
  countedCash: number;
  expectedCash: number;
  cashPaidOut: number;
  variance: number;
  notes: string | null;
  closedAt: Date;
  closedBy: {
    name: string;
    role: string;
  };
}

/**
 * Paginated Shift Close history for Managers and Owners (finance.view).
 */
export async function getCashCloseHistory(
  gymId: string,
  options: { page?: number; pageSize?: number } = {}
): Promise<{ rows: CashCloseHistoryRow[]; totalCount: number; totalPages: number; page: number; pageSize: number }> {
  const page = Math.max(1, options.page ?? 1);
  const pageSize = Math.min(Math.max(1, options.pageSize ?? 25), 100);
  const skip = (page - 1) * pageSize;

  const [totalCount, rows] = await Promise.all([
    prisma.cashDrawerClose.count({ where: { gymId } }),
    prisma.cashDrawerClose.findMany({
      where: { gymId },
      orderBy: { closedAt: "desc" },
      skip,
      take: pageSize,
      select: {
        id: true,
        shiftDateIst: true,
        windowStart: true,
        windowEnd: true,
        countedCash: true,
        expectedCash: true,
        cashPaidOut: true,
        variance: true,
        notes: true,
        closedAt: true,
        closedBy: {
          select: {
            name: true,
            role: true,
          },
        },
      },
    }),
  ]);

  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  return { rows, totalCount, totalPages, page, pageSize };
}
