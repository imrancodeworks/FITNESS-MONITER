/**
 * A gym run for fourteen months on a mocked calendar, using the real billing, freeze, cancel,
 * payroll and report code. After every simulated week the books must still add up.
 */
import { after, before, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { prisma } from "../src/backend/prisma";
import { cancelMembership, collectPayment, createMembershipWithPayment, voidPayment, BillingError } from "../src/backend/billing";
import { freezeMembership, unfreezeMembership } from "../src/backend/membership-freeze";
import { getProfitLoss, getProfitLossTrend } from "../src/backend/profit-loss";
import { getPayroll } from "../src/backend/payroll";
import { istMonthRange } from "../src/backend/trainer-stats";
import { evaluateAccess, pickCurrentMembership } from "../src/shared/access";
import { membershipBalance, round2 } from "../src/shared/payments";
import { ptCommission, sessionCommission } from "../src/shared/crm";
import { istAddDays, istDateKey, istDayDiff, istMidnight, istPlanEnd, istStartOfDay } from "../src/shared/ist-date";

const DAY0 = istMidnight("2026-01-28"); // runs across a short February and a year end
const at = (day: number, hour = 11) => new Date(istAddDays(DAY0, day).getTime() + hour * 3_600_000);
const tag = `SIM-${Date.now()}`;
let seed = 20261212;
const rand = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n; };

let gym: { id: string; gstin: string | null };
let actor: { userId: string; role: "BRANCH_MANAGER" };
let trainerId = "";
const plans: { id: string; months: number | null; days: number | null; fee: number }[] = [];
const members: string[] = [];
let collected = 0;
const used = new Map<string, number>(); // membershipId -> paused days it should have been given

const tx = <T>(fn: Parameters<typeof prisma.$transaction>[0]) => prisma.$transaction(fn as never, { timeout: 30_000 }) as Promise<T>;
const cash = (amount: number) => ({ amount, mode: "CASH" as const, isSplitPayment: false, splitCashAmount: null, splitUpiAmount: null, referenceNumber: "", notes: "" });
const rows = () => prisma.membership.findMany({ where: { gymId: gym.id }, include: { plan: true, freezes: true, allocations: { where: { payment: { isReversed: false } } } }, orderBy: { startDate: "asc" } });
const refused = async (p: Promise<unknown>) => { try { await p; return false; } catch (e) { if (e instanceof BillingError || /freeze|expired|Cannot/i.test((e as Error).message)) return true; throw e; } };

describe("fourteen months of running a gym", () => {
  before(async () => {
    mock.timers.enable({ apis: ["Date"], now: at(0).getTime() });
    gym = await prisma.gym.create({ data: { name: tag, slug: tag.toLowerCase(), planTier: "ENTERPRISE", maxActiveMembers: 500 } });
    const user = await prisma.user.create({ data: { gymId: gym.id, name: "Sim Manager", email: `${tag}@example.test`, password: "x", role: "BRANCH_MANAGER", monthlySalary: 20000 } });
    actor = { userId: user.id, role: "BRANCH_MANAGER" };
    trainerId = (await prisma.trainer.create({ data: { gymId: gym.id, name: "Sim Trainer", phone: "+919800000009", baseMonthlySalary: 15000, ptCommissionPercent: 30 } })).id;
    for (const p of [{ months: 1, days: null, fee: 1500 }, { months: 3, days: null, fee: 4000 }, { months: 12, days: null, fee: 13999 }, { months: null, days: 15, fee: 700 }, { months: null, days: 1, fee: 150 }]) {
      const row = await prisma.membershipPlan.create({ data: { gymId: gym.id, name: `${tag}-${p.months ?? 0}m${p.days ?? 0}d`, durationMonths: p.months, durationDays: p.days, durationUnit: p.days ? "DAYS" : "MONTHS", fee: p.fee } });
      plans.push({ id: row.id, ...p });
    }
  });

  after(async () => { mock.timers.reset(); await prisma.$disconnect(); });

  async function checkBooks(day: number) {
    const all = await rows();
    const byMember = Map.groupBy(all, (m) => m.memberId);
    for (const m of all) {
      const b = membershipBalance(m);
      assert.ok(b.balance >= -0.001 && b.totalPaid >= 0, `day ${day}: over-collected on ${m.id}`);
      const length = m.plan!.durationDays ? { days: m.plan!.durationDays } : { months: m.plan!.durationMonths! };
      // Paid-for length plus paused days, wherever pausing moved the plan to.
      const base = istDayDiff(m.startDate, istPlanEnd(m.startDate, length));
      const actual = istDayDiff(m.startDate, m.endDate);
      const paused = used.get(m.id) ?? 0;
      assert.ok(m.plan!.durationDays ? actual === base + paused : Math.abs(actual - base - paused) <= 3, `day ${day}: ${m.id} covers ${actual + 1} days, expected ${base + paused + 1}`);
    }
    for (const list of byMember.values()) {
      for (let i = 1; i < list.length; i++) assert.ok(list[i]!.startDate > list[i - 1]!.endDate, `day ${day}: two plans of one member overlap`);
      const now = new Date();
      const running = list.filter((m) => istStartOfDay(m.startDate) <= now && istDateKey(m.endDate) >= istDateKey(now));
      if (running.length) assert.equal(pickCurrentMembership(list, now)!.id, running[0]!.id, `day ${day}: wrong current plan`);
    }
    const payments = await prisma.payment.aggregate({ where: { gymId: gym.id, isReversed: false }, _sum: { amount: true, cgstAmount: true, sgstAmount: true } });
    assert.equal(round2(payments._sum.amount ?? 0), round2(collected), `day ${day}: recorded money differs from money taken`);
    const allocated = all.reduce((s, m) => s + membershipBalance(m).totalPaid, 0);
    const pt = await prisma.payment.aggregate({ where: { gymId: gym.id, isReversed: false, ptPackageId: { not: null } }, _sum: { amount: true } });
    assert.equal(round2(allocated + (pt._sum.amount ?? 0)), round2(collected), `day ${day}: money not attached to a plan`);
  }

  it("keeps plans, money, access and reports consistent", { timeout: 600_000 }, async () => {
    for (let day = 0; day < 420; day++) {
      mock.timers.setTime(at(day).getTime());
      // New joiners.
      if (members.length < 60 && rand(5) === 0) {
        const member = await prisma.member.create({ data: { gymId: gym.id, memberId: `${tag}-${members.length}`, fullName: `Sim ${members.length}`, phoneNumber: `+9170${String(Date.now()).slice(-5)}${String(members.length).padStart(3, "0")}` } });
        members.push(member.id);
        const plan = plans[rand(plans.length)]!;
        const paid = [plan.fee, round2(plan.fee / 2), 0][rand(3)]!;
        await tx((t) => createMembershipWithPayment(t, gym, actor, { memberId: member.id, planId: plan.id, start: { kind: "immediate" }, discount: 0, admissionFee: 0, idempotencyKey: randomUUID(), payment: paid ? cash(paid) : null, action: "MEMBERSHIP_CREATED" }));
        collected = round2(collected + paid);
      }
      const all = await rows();
      for (const m of all) {
        const balance = membershipBalance(m).balance;
        const daysLeft = istDayDiff(new Date(), m.endDate);
        const roll = rand(1000);
        if (balance > 0 && roll < 40) {
          const amount = rand(2) ? balance : round2(balance / 3);
          await tx((t) => collectPayment(t, gym, actor, { membershipId: m.id }, { ...cash(amount), date: istStartOfDay(new Date()), idempotencyKey: randomUUID() }));
          collected = round2(collected + amount);
        } else if (daysLeft >= -5 && daysLeft <= 7 && roll < 120 && !all.some((o) => o.memberId === m.memberId && o.startDate > m.startDate)) {
          const plan = plans[rand(plans.length)]!;
          await tx((t) => createMembershipWithPayment(t, gym, actor, { memberId: m.memberId, planId: plan.id, start: { kind: "after-current" }, discount: 0, admissionFee: 0, idempotencyKey: randomUUID(), payment: cash(plan.fee), action: "MEMBERSHIP_RENEWED" }));
          collected = round2(collected + plan.fee);
        } else if (daysLeft > 8 && istStartOfDay(m.startDate) <= new Date() && roll >= 120 && roll < 124 && !m.freezes.some((f) => f.status === "ACTIVE")) {
          const length = 3 + rand(10);
          const from = istDateKey(istAddDays(new Date(), rand(3)));
          const to = istDateKey(istAddDays(istMidnight(from), length - 1));
          if (!(await refused(freezeMembership(gym.id, actor.userId, actor.role, { membershipId: m.id, startDate: from, endDate: to, reason: null, idempotencyKey: randomUUID() })))) used.set(m.id, (used.get(m.id) ?? 0) + length);
        } else if (roll >= 124 && roll < 160) {
          const freeze = m.freezes.find((f) => f.status === "ACTIVE" && f.endDate >= new Date());
          if (freeze) {
            const out = await unfreezeMembership(gym.id, freeze.id, actor.userId, actor.role);
            used.set(m.id, (used.get(m.id) ?? 0) - out.unusedDays);
          }
        } else if (roll >= 800 && m.startDate > new Date()) {
          // A booking made by mistake: refused while paid, allowed once the payment is cancelled.
          const held = await prisma.paymentAllocation.findMany({ where: { membershipId: m.id, payment: { isReversed: false } }, select: { paymentId: true, amount: true } });
          if (held.length) assert.ok(await refused(tx((t) => cancelMembership(t, gym.id, actor, m.id, "booked twice"))));
          for (const a of held) { await tx((t) => voidPayment(t, gym.id, actor, a.paymentId, "booked twice")); collected = round2(collected - a.amount); }
          await tx((t) => cancelMembership(t, gym.id, actor, m.id, "booked twice"));
        }
      }
      if (day % 7 === 6) await checkBooks(day);
    }
    assert.ok(members.length >= 50, `only ${members.length} members joined`);
    const seen = async (action: string) => prisma.auditLog.count({ where: { gymId: gym.id, action } });
    const counts = { renewals: await seen("MEMBERSHIP_RENEWED"), payments: await seen("PAYMENT_RECORDED"), pauses: await seen("MEMBERSHIP_FROZEN"), resumed: await seen("MEMBERSHIP_UNFROZEN"), cancelled: await seen("MEMBERSHIP_CANCELLED") };
    console.log("simulated", members.length, "members:", JSON.stringify(counts));
    for (const [name, n] of Object.entries(counts)) assert.ok(n > 0, `the run never exercised ${name}`);

    // The door agrees with the books for every member on the last day.
    const final = await prisma.member.findMany({ where: { gymId: gym.id }, include: { memberships: { include: { plan: true, freezes: true, allocations: { where: { payment: { isReversed: false } } } } } } });
    for (const member of final) {
      const current = pickCurrentMembership(member.memberships);
      const decision = evaluateAccess(member, new Date());
      const entitled = Boolean(current && istStartOfDay(current.startDate) <= new Date() && istDateKey(current.endDate) >= istDateKey(new Date())
        && membershipBalance(current).balance <= 0 && !current.freezes.some((f) => f.status === "ACTIVE" && f.startDate <= new Date() && f.endDate >= new Date()));
      assert.equal(decision.allowed, entitled, `door decision for ${member.fullName}: ${decision.reason}`);
    }

    // Monthly profit and loss adds up to the money actually taken, and the trend agrees with it.
    let revenue = 0;
    const months: string[] = [];
    for (let day = 0; day < 420; day++) { const key = istDateKey(at(day)).slice(0, 7); if (!months.includes(key)) months.push(key); }
    for (const month of months) revenue += (await getProfitLoss(gym.id, month)).revenue;
    assert.equal(round2(revenue), collected);
    for (const row of await getProfitLossTrend(gym.id, months.at(-1)!, 12)) {
      const single = await getProfitLoss(gym.id, row.month);
      assert.equal(round2(row.revenue), round2(single.revenue), `revenue ${row.month}`);
      assert.equal(round2(row.expenses), round2(single.totalOutflow), `expenses ${row.month}`);
    }
    const beforeJoin = await getProfitLoss(gym.id, "2025-12");
    assert.equal(beforeJoin.totalOutflow, 0, "no salary is charged to months before anyone was hired");
  });

  it("pays every rupee of trainer commission exactly once", async () => {
    mock.timers.setTime(at(430).getTime());
    const member = members[0]!;
    const pkg = await prisma.personalTrainingSession.create({ data: { gymId: gym.id, trainerId, memberId: member, totalSessions: 7, startDate: istStartOfDay(new Date()), endDate: istAddDays(new Date(), 200), packageFee: 9999, trainerCommissionAmount: ptCommission(9999, 30) } });
    const logSession = (n: number) => prisma.pTSessionLog.create({ data: { gymId: gym.id, sessionId: pkg.id, trainerId, memberId: member, sessionNumber: n, sessionDate: new Date(), commissionAmount: sessionCommission(pkg.trainerCommissionAmount, 7, n) } });
    let paid = 0;
    const run = async (month: string) => {
      const row = (await getPayroll(gym.id, istMonthRange(month))).find((r) => r.id === trainerId)!;
      if (row.paid) return;
      await prisma.payrollPayment.create({ data: { gymId: gym.id, month, payeeType: "TRAINER", payeeId: trainerId, payeeName: row.name, baseSalary: row.salary, commission: row.commission, bonus: 0, totalAmount: row.salary + row.commission, paymentMode: "CASH", paidById: actor.userId } });
      paid = round2(paid + row.commission);
    };
    const month = () => istDateKey(new Date()).slice(0, 7);
    await logSession(1); await logSession(2);
    await run(month());          // paid early in the month
    await logSession(3);         // delivered after the run
    const first = month();
    mock.timers.setTime(at(465).getTime());
    await logSession(4); await logSession(5);
    await run(month());          // picks up session 3
    await logSession(6); await logSession(7);
    mock.timers.setTime(at(500).getTime());
    await run(month());
    await run(first);            // already paid: nothing moves
    assert.equal(paid, ptCommission(9999, 30), "all seven sessions paid once");
  });
});
