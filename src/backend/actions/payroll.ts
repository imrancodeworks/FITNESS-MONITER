"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/backend/prisma";
import { log } from "@/backend/logger";
import { AuthorizationError, requireCapability, type StaffContext } from "@/backend/auth-guard";
import { getCurrentGymId } from "@/backend/gym";
import { assertFeatureForAction } from "@/backend/feature-flags";
import { writeAudit } from "@/backend/audit";
import { istMonthRange } from "@/backend/trainer-stats";
import { getPayroll } from "@/backend/payroll";
import { MAX_PAYROLL_AMOUNT, payrollTotal, salaryForDays } from "@/shared/payroll";
import { parseIstDay } from "@/shared/ist-date";
import { round2 } from "@/shared/payments";
import { istDateKey } from "@/shared/time";

export interface PayrollResult {
  ok: boolean;
  error?: string;
  message?: string;
}

const amount = z.number().finite().min(0, "Amounts cannot be negative").max(MAX_PAYROLL_AMOUNT, "Amount is too large");

const salaryInput = z.strictObject({
  type: z.enum(["TRAINER", "STAFF"]),
  id: z.string().min(1).max(60),
  salary: amount,
  commissionPercent: z.number().finite().min(0, "Commission must be 0–100%").max(100, "Commission must be 0–100%").nullable(),
  payType: z.enum(["MONTHLY", "DAILY"]),
  dailyRate: amount,
  joinedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick the joining date"),
  leftOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a real date").nullable(),
});

const runInput = z.strictObject({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Pick a month"),
  paymentMode: z.enum(["CASH", "UPI", "BANK_TRANSFER", "CARD"]),
  bonusNote: z.string().trim().max(120),
  items: z
    .array(z.strictObject({ key: z.string().min(1).max(80), bonus: amount, days: z.number().int("Days must be a whole number").min(0).max(31).nullable() }))
    .min(1, "Select at least one employee")
    .max(500),
});

/** The gym being paid for, once the caller has passed the guard. */
async function payrollContext(ctx: StaffContext) {
  const gymId = await getCurrentGymId();
  await assertFeatureForAction(gymId, "trainer_payroll");
  return { gymId, actor: { userId: ctx.userId, role: ctx.role } };
}

function refresh() {
  revalidatePath("/reports/trainers");
  revalidatePath("/reports/profit-loss");
  revalidatePath("/trainers");
}

function failure(err: unknown, fallback: string): PayrollResult {
  if (err instanceof AuthorizationError) return { ok: false, error: err.message };
  log.error("actions.payroll", fallback, err);
  return { ok: false, error: fallback };
}

/** Sets an employee's fixed monthly salary (and, for trainers, the PT commission %). */
export async function saveSalary(input: z.input<typeof salaryInput>): Promise<PayrollResult> {
  try {
    const { gymId, actor } = await payrollContext(await requireCapability("staff.manage"));
    const parsed = salaryInput.safeParse(input);
    if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid salary" };
    const { type, id, commissionPercent } = parsed.data;
    const salary = round2(parsed.data.salary);
    const joinedOn = parseIstDay(parsed.data.joinedOn);
    const leftOn = parsed.data.leftOn ? parseIstDay(parsed.data.leftOn) : null;
    if (!joinedOn || (parsed.data.leftOn && !leftOn)) return { ok: false, error: "Pick real calendar dates." };
    if (leftOn && leftOn < joinedOn) return { ok: false, error: "The last working day cannot be before the joining date." };
    const terms = { payType: parsed.data.payType, dailyRate: round2(parsed.data.dailyRate), joinedOn, leftOn };
    const found = await prisma.$transaction(async (tx) => {
      const before =
        type === "TRAINER"
          ? await tx.trainer.findFirst({ where: { id, gymId }, select: { baseMonthlySalary: true, ptCommissionPercent: true } })
          : await tx.user.findFirst({ where: { id, gymId, role: { in: ["BRANCH_MANAGER", "FRONT_DESK", "TRAINER"] } }, select: { monthlySalary: true } });
      if (!before) return false;
      if (type === "TRAINER") {
        // Past PT deals keep the commission booked at sale; a new % applies to new packages only.
        await tx.trainer.update({ where: { id }, data: { ...terms, baseMonthlySalary: salary, ...(commissionPercent === null ? {} : { ptCommissionPercent: commissionPercent }) } });
      } else {
        await tx.user.update({ where: { id }, data: { ...terms, monthlySalary: salary } });
      }
      await writeAudit(tx, { gymId, action: "SALARY_UPDATED", actor, entity: type === "TRAINER" ? "Trainer" : "User", entityId: id, before, after: { salary, commissionPercent, ...terms } });
      return true;
    });
    if (!found) return { ok: false, error: "Employee not found." };
    refresh();
    return { ok: true, message: "Salary saved." };
  } catch (err) {
    return failure(err, "Could not save the salary. Please try again.");
  }
}

/**
 * Records payment to the selected employees for a month. Salary and commission are
 * recomputed here (only the bonus comes from the form), and the unique key on
 * PayrollPayment means a second click or a second manager cannot pay twice.
 */
export async function runPayroll(input: z.input<typeof runInput>): Promise<PayrollResult> {
  try {
    const { gymId, actor } = await payrollContext(await requireCapability("staff.manage"));
    const parsed = runInput.safeParse(input);
    if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid payroll request" };
    const d = parsed.data;
    if (d.month > istDateKey(new Date()).slice(0, 7)) return { ok: false, error: "You cannot run payroll for a future month." };

    const rows = new Map((await getPayroll(gymId, istMonthRange(d.month))).map((r) => [r.key, r]));
    const data = [...new Map(d.items.map((i) => [i.key, i])).values()].flatMap(({ key, bonus, days }) => {
      const r = rows.get(key);
      if (!r || r.paid) return [];
      // The manager may correct the days actually worked; the rate always comes from the record.
      const daysPaid = Math.min(days ?? r.days, r.monthDays);
      const salary = days === null ? r.salary : salaryForDays({ payType: r.payType, monthlyRate: r.monthlyRate, dailyRate: r.dailyRate, joinedOn: new Date(), leftOn: null }, d.month, daysPaid);
      const total = payrollTotal(salary, r.commission, round2(bonus));
      if (total <= 0) return [];
      return [{
        gymId, month: d.month, payeeType: r.type, payeeId: r.id, payeeName: r.name,
        baseSalary: salary, daysPaid, commission: r.commission, bonus: round2(bonus), bonusNote: bonus > 0 ? d.bonusNote || null : null,
        totalAmount: total, paymentMode: d.paymentMode, paidById: actor.userId,
      }];
    });
    if (!data.length) return { ok: false, error: "Nothing to pay: the selected employees are already paid or have no amount due." };

    const created = await prisma.$transaction(async (tx) => {
      const { count } = await tx.payrollPayment.createMany({ data, skipDuplicates: true });
      if (count) {
        await writeAudit(tx, {
          gymId, action: "PAYROLL_RUN", actor, entity: "PayrollPayment", entityId: d.month,
          after: { month: d.month, paymentMode: d.paymentMode, employees: count, payments: data.map((p) => ({ name: p.payeeName, total: p.totalAmount, bonus: p.bonus })) },
        });
      }
      return count;
    });
    refresh();
    if (!created) return { ok: false, error: "These employees were just paid by someone else. Refresh the page." };
    return { ok: true, message: `Payroll recorded for ${created} employee${created === 1 ? "" : "s"}.` };
  } catch (err) {
    return failure(err, "Could not run payroll. Please try again.");
  }
}

/** Removes a payment recorded by mistake; the audit log keeps the full record. */
export async function undoPayrollPayment(paymentId: string): Promise<PayrollResult> {
  try {
    const { gymId, actor } = await payrollContext(await requireCapability("staff.manage"));
    const removed = await prisma.$transaction(async (tx) => {
      const before = await tx.payrollPayment.findFirst({ where: { id: String(paymentId).slice(0, 60), gymId } });
      if (!before) return false;
      const { count } = await tx.payrollPayment.deleteMany({ where: { id: before.id, gymId } });
      if (!count) return false;
      await writeAudit(tx, { gymId, action: "PAYROLL_PAYMENT_UNDONE", actor, entity: "PayrollPayment", entityId: before.id, before });
      return true;
    });
    if (!removed) return { ok: false, error: "That payment was already removed." };
    refresh();
    return { ok: true, message: "Payment removed. You can pay again." };
  } catch (err) {
    return failure(err, "Could not undo the payment. Please try again.");
  }
}
