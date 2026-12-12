"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { requireCapability } from "@/backend/auth-guard";
import { getCurrentGym } from "@/backend/gym";
import { prisma } from "@/backend/prisma";
import { assertFeatureForAction } from "@/backend/feature-flags";
import { parseIstDay } from "@/shared/ist-date";
import { writeAudit } from "@/backend/audit";
import { formFields } from "@/backend/form-data";

const expenseInput = z.strictObject({
  category: z.enum(["RENT", "ELECTRICITY_UTILITIES", "STAFF_SALARY", "EQUIPMENT_MAINTENANCE", "POS_INVENTORY", "MARKETING_ADS", "CLEANING_SUPPLIES", "OTHER"]),
  title: z.string().trim().min(2).max(120),
  amount: z.coerce.number().positive().finite().max(100_000_000),
  paymentMode: z.enum(["CASH", "UPI", "BANK_TRANSFER", "CARD"]),
  expenseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  isRecurringMonthly: z.preprocess((value) => value === "true", z.boolean()),
  notes: z.string().trim().max(500).optional(),
  idempotencyKey: z.string().uuid(),
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
});

export async function recordGymExpense(formData: FormData): Promise<void> {
  const ctx = await requireCapability("finance.view");
  const gym = await getCurrentGym();
  await assertFeatureForAction(gym.id, "profit_loss_erp");
  const parsed = expenseInput.safeParse(formFields(formData));
  if (!parsed.success) throw new Error("Expense details are invalid.");
  const input = parsed.data;
  const expenseDate = parseIstDay(input.expenseDate);
  if (!expenseDate) throw new Error("Choose a valid expense date.");
  await prisma.$transaction(async (tx) => {
    const existing = await tx.gymExpense.findUnique({ where: { gymId_idempotencyKey: { gymId: gym.id, idempotencyKey: input.idempotencyKey } }, select: { id: true } });
    if (existing) return;
    const expense = await tx.gymExpense.create({
      data: { gymId: gym.id, category: input.category, title: input.title, amount: input.amount, paymentMode: input.paymentMode,
        expenseDate, isRecurringMonthly: input.isRecurringMonthly, notes: input.notes || null, recordedById: ctx.userId, idempotencyKey: input.idempotencyKey },
      select: { id: true, category: true, title: true, amount: true, paymentMode: true, expenseDate: true, isRecurringMonthly: true },
    });
    await writeAudit(tx, { gymId: gym.id, action: "EXPENSE_RECORDED", actor: { userId: ctx.userId, role: ctx.role }, entity: "GymExpense", entityId: expense.id, after: expense });
  });
  revalidatePath("/reports/profit-loss");
}

const reverseInput = z.strictObject({ id: z.string().uuid(), month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) });

export async function voidGymExpense(formData: FormData): Promise<void> {
  const ctx = await requireCapability("finance.view");
  const gym = await getCurrentGym();
  await assertFeatureForAction(gym.id, "profit_loss_erp");
  const parsed = reverseInput.safeParse(formFields(formData));
  if (!parsed.success) throw new Error("Expense reference is invalid.");
  await prisma.$transaction(async (tx) => {
    const expense = await tx.gymExpense.findFirst({ where: { id: parsed.data.id, gymId: gym.id, isReversed: false },
      select: { id: true, category: true, title: true, amount: true, expenseDate: true, paymentMode: true, isRecurringMonthly: true } });
    if (!expense) return;
    const updated = await tx.gymExpense.updateMany({ where: { id: expense.id, gymId: gym.id, isReversed: false }, data: { isReversed: true, reversedAt: new Date(), reversedById: ctx.userId } });
    if (updated.count !== 1) return;
    await writeAudit(tx, { gymId: gym.id, action: "EXPENSE_VOIDED", actor: { userId: ctx.userId, role: ctx.role }, entity: "GymExpense", entityId: expense.id, before: expense, after: { isReversed: true } });
  });
  revalidatePath("/reports/profit-loss");
}
