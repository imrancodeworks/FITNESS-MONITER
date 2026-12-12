import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { prisma } from "../src/backend/prisma";
import { getProfitLoss, getProfitLossTrend, istMonthRange, parseProfitLossMonth } from "../src/backend/profit-loss";
import { isFeatureEnabled } from "../src/backend/feature-flags";
import { can } from "../src/shared/permissions";
import { sanitizeSpreadsheetCell } from "../src/backend/member-import";
import { writeAudit } from "../src/backend/audit";

describe("Monthly Profit & Loss ERP", () => {
  it("parses a bounded month and computes IST calendar boundaries", () => {
    assert.equal(parseProfitLossMonth("2026-11", new Date("2026-11-30T20:00:00Z")), "2026-11");
    assert.equal(parseProfitLossMonth("2026-13", new Date("2026-11-30T18:00:00Z")), "2026-11");
    const range = istMonthRange("2026-11");
    assert.equal(range.start.toISOString(), "2026-10-31T18:30:00.000Z");
    assert.equal(range.end.toISOString(), "2026-11-30T18:30:00.000Z");
  });

  it("aggregates tenant revenue, operating costs, trainer salary and trends in SQL", async () => {
    const suffix = randomUUID(); let observed = false;
    try {
      await prisma.$transaction(async (tx) => {
        const gym = await tx.gym.create({ data: { name: "P&L rollback fixture", slug: `pl-${suffix}` }, select: { id: true } });
        const user = await tx.user.create({ data: { gymId: gym.id, name: "Finance fixture", email: `pl-${suffix}@example.invalid`, password: "not-a-login", role: "BRANCH_MANAGER" }, select: { id: true } });
        const member = await tx.member.create({ data: { gymId: gym.id, memberId: "PL-1", fullName: "Finance fixture member", phoneNumber: `9${suffix.replaceAll("-", "").slice(0, 10)}` }, select: { id: true } });
        await tx.trainer.create({ data: { gymId: gym.id, name: "Finance trainer", phone: `8${suffix.replaceAll("-", "").slice(0, 9)}`, baseMonthlySalary: 50, joinedOn: istMonthRange(parseProfitLossMonth(null)).start }, select: { id: true } });
        const { start } = istMonthRange(parseProfitLossMonth(null));
        await tx.payment.create({ data: { gymId: gym.id, memberId: member.id, amount: 500, date: new Date(start.getTime()+86400000), method: "CASH", recordedById: user.id }, select: { id: true } });
        await tx.posSale.create({ data: { gymId: gym.id, itemName: "Water", quantity: 1, unitPrice: 200, totalAmount: 200, paymentMode: "CASH", soldById: user.id, idempotencyKey: `pl-${suffix}` }, select: { id: true } });
        const expense = await tx.gymExpense.create({ data: { gymId: gym.id, category: "RENT", title: "Unit rent", amount: 100, paymentMode: "UPI", expenseDate: new Date(start.getTime()+86400000), recordedById: user.id, idempotencyKey: `pl-${suffix}` }, select: { id: true, amount: true } });
        await writeAudit(tx, { gymId: gym.id, action: "EXPENSE_RECORDED", actor: { userId: user.id, role: "BRANCH_MANAGER" }, entity: "GymExpense", entityId: expense.id, after: expense });
        const totals = await getProfitLoss(gym.id, parseProfitLossMonth(null), tx);
        assert.equal(totals.membershipRevenue, 500); assert.equal(totals.ptRevenue, 0); assert.equal(totals.posRevenue, 200);
        assert.equal(totals.expenseTotal, 100); assert.equal(totals.trainerBaseSalary, 50); assert.equal(totals.totalOutflow, 150);
        assert.equal(totals.netProfit, 550); assert.equal(totals.marginPct, (550 / 700) * 100);
        assert.equal(totals.expensesByCategory.find((row) => row.category === "RENT")?.amount, 100);
        assert.equal(await tx.auditLog.count({ where: { gymId: gym.id, action: "EXPENSE_RECORDED", entityId: expense.id } }), 1);
        const trend = await getProfitLossTrend(gym.id, parseProfitLossMonth(null), 6, tx);
        assert.equal(trend.length, 6); assert.equal(trend.at(-1)?.revenue, 700);
        observed = true; throw new Error("ROLLBACK_PROFIT_LOSS_FIXTURE");
      });
    } catch (error) { assert.match(String(error), /ROLLBACK_PROFIT_LOSS_FIXTURE/); }
    assert.equal(observed, true);
    assert.equal(await prisma.gym.count({ where: { slug: `pl-${suffix}` } }), 0);
  });

  it("enforces finance RBAC, defaults the feature on, and neutralizes spreadsheet formulas", async () => {
    assert.equal(can("BRANCH_MANAGER", "finance.view"), true); assert.equal(can("CHAIN_OWNER", "finance.view"), true);
    assert.equal(can("FRONT_DESK", "finance.view"), false); assert.equal(can("TRAINER", "finance.view"), false);
    const suffix = randomUUID();
    await prisma.$transaction(async (tx) => {
      const gym = await tx.gym.create({ data: { name: "P&L flag fixture", slug: `plflag-${suffix}`, planTier: "GROWTH_PRO", subscriptionStatus: "ACTIVE" }, select: { id: true } });
      assert.equal(await isFeatureEnabled(gym.id, "profit_loss_erp", tx), true);
      await tx.setting.create({ data: { gymId: gym.id, key: "profit_loss_erp", value: "false" }, select: { id: true } });
      assert.equal(await isFeatureEnabled(gym.id, "profit_loss_erp", tx), false);
      throw new Error("ROLLBACK_PROFIT_LOSS_FLAG");
    }).catch((error) => assert.match(String(error), /ROLLBACK_PROFIT_LOSS_FLAG/));
    assert.equal(sanitizeSpreadsheetCell("=1+1"), "'=1+1");
    assert.equal(sanitizeSpreadsheetCell(" @SUM(A1:A2)"), "' @SUM(A1:A2)");
    assert.equal(sanitizeSpreadsheetCell("Rent"), "Rent");
  });

  it("enforces gym-leading idempotency at the database boundary", async () => {
    const suffix = randomUUID(); let observed = false;
    await prisma.$transaction(async (tx) => {
      const gym = await tx.gym.create({ data: { name: "P&L idempotency fixture", slug: `plid-${suffix}` }, select: { id: true } });
      const user = await tx.user.create({ data: { gymId: gym.id, name: "Finance fixture", email: `plid-${suffix}@example.invalid`, password: "not-a-login", role: "BRANCH_MANAGER" }, select: { id: true } });
      const input = { gymId: gym.id, category: "OTHER" as const, title: "Fixture", amount: 10, paymentMode: "CASH" as const, expenseDate: new Date(), recordedById: user.id, idempotencyKey: suffix };
      await tx.gymExpense.createMany({ data: [input], skipDuplicates: true });
      await tx.gymExpense.createMany({ data: [input], skipDuplicates: true });
      assert.equal(await tx.gymExpense.count({ where: { gymId: gym.id, idempotencyKey: suffix } }), 1);
      observed = true; throw new Error("ROLLBACK_PROFIT_LOSS_IDEMPOTENCY");
    }).catch((error) => assert.match(String(error), /ROLLBACK_PROFIT_LOSS_IDEMPOTENCY/));
    assert.equal(observed, true);
  });
});
