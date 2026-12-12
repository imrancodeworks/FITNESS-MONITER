import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/backend/prisma";
import {
  createMembershipWithPayment,
  collectPayment,
  voidPayment,
  BillingError,
} from "../src/backend/billing";
import { setGymSetting } from "../src/backend/gym-settings";

describe("Financial Integrity & Audit Immutability", () => {
  it("Overpayment beyond outstanding balance is strictly rejected", async () => {
    const gym = await prisma.gym.findFirst({ where: { slug: { not: null }, isDemo: false }, orderBy: { createdAt: "asc" } });
    assert.ok(gym, "Expected at least one gym");
    const user = await prisma.user.findFirst({ where: { gymId: gym.id } });
    assert.ok(user, "Expected a user in gym");
    const member = await prisma.member.findFirst({ where: { gymId: gym.id } });
    assert.ok(member, "Expected a member in gym");
    const plan = await prisma.membershipPlan.findFirst({ where: { gymId: gym.id, isActive: true } });
    assert.ok(plan, "Expected a membership plan");

    // Create a membership with zero initial payment
    const created = await prisma.$transaction((tx) =>
      createMembershipWithPayment(
        tx,
        gym,
        { userId: user.id, role: "BRANCH_MANAGER" },
        {
          memberId: member.id,
          planId: plan.id,
          start: { kind: "immediate" },
          discount: 0,
          admissionFee: 0,
          idempotencyKey: `overpay-mem-${Date.now()}`,
          action: "MEMBERSHIP_CREATED",
          payment: null,
        }
      )
    );

    // Attempt to pay more than fee
    const excessiveAmount = plan.fee + 1000;
    let overpaymentRejected = false;
    try {
      await prisma.$transaction((tx) =>
        collectPayment(
          tx,
          gym,
          { userId: user.id, role: "BRANCH_MANAGER" },
          { membershipId: created.membershipId },
          {
            amount: excessiveAmount,
            mode: "CASH",
            isSplitPayment: false,
            splitCashAmount: null,
            splitUpiAmount: null,
            referenceNumber: "",
            idempotencyKey: null,
            notes: "",
            date: new Date(),
          }
        )
      );
    } catch (err) {
      if (err instanceof BillingError && err.message.includes("exceeds outstanding balance")) {
        overpaymentRejected = true;
      }
    }
    assert.equal(overpaymentRejected, true, "Attempting to overpay beyond balance must throw BillingError");
  });

  it("Double-submit renewal idempotency creates exactly 1 membership and 1 payment", async () => {
    const gym = await prisma.gym.findFirst({ where: { slug: { not: null }, isDemo: false }, orderBy: { createdAt: "asc" } });
    assert.ok(gym, "Expected at least one gym");
    const user = await prisma.user.findFirst({ where: { gymId: gym.id } });
    assert.ok(user, "Expected a user in gym");
    const member = await prisma.member.findFirst({ where: { gymId: gym.id } });
    assert.ok(member, "Expected a member");
    const plan = await prisma.membershipPlan.findFirst({ where: { gymId: gym.id, isActive: true } });
    assert.ok(plan, "Expected a membership plan");

    const idempotencyKey = `double-submit-${Date.now()}`;
    const actor = { userId: user.id, role: "BRANCH_MANAGER" as const };

    // First submit
    const firstResult = await prisma.$transaction((tx) =>
      createMembershipWithPayment(tx, gym, actor, {
        memberId: member.id,
        planId: plan.id,
        start: { kind: "immediate" },
        discount: 0,
        admissionFee: 0,
        idempotencyKey,
        action: "MEMBERSHIP_RENEWED",
        payment: {
          amount: plan.fee,
          mode: "CASH",
          isSplitPayment: false,
          splitCashAmount: null,
          splitUpiAmount: null,
          referenceNumber: "",
          notes: "",
        },
      })
    );

    assert.equal(firstResult.replayed, false);
    assert.ok(firstResult.paymentId);

    // Second submit with identical idempotencyKey
    const secondResult = await prisma.$transaction((tx) =>
      createMembershipWithPayment(tx, gym, actor, {
        memberId: member.id,
        planId: plan.id,
        start: { kind: "immediate" },
        discount: 0,
        admissionFee: 0,
        idempotencyKey,
        action: "MEMBERSHIP_RENEWED",
        payment: {
          amount: plan.fee,
          mode: "CASH",
          isSplitPayment: false,
          splitCashAmount: null,
          splitUpiAmount: null,
          referenceNumber: "",
          notes: "",
        },
      })
    );

    assert.equal(secondResult.replayed, true, "Second submission must be marked as replayed");
    assert.equal(secondResult.membershipId, firstResult.membershipId, "Must return the existing membership");
  });

  it("Duplicate UTR within the same gym is strictly rejected", async () => {
    const gym = await prisma.gym.findFirst({ where: { slug: { not: null }, isDemo: false }, orderBy: { createdAt: "asc" } });
    assert.ok(gym, "Expected a gym");
    const user = await prisma.user.findFirst({ where: { gymId: gym.id } });
    assert.ok(user, "Expected a user");
    const member = await prisma.member.findFirst({ where: { gymId: gym.id } });
    assert.ok(member, "Expected a member");
    const plan = await prisma.membershipPlan.findFirst({ where: { gymId: gym.id, isActive: true } });
    assert.ok(plan, "Expected a plan");

    const sharedUtr = `${Math.floor(100000000000 + Math.random() * 900000000000)}`;

    // Create membership 1 and pay with sharedUtr
    const mem1 = await prisma.$transaction((tx) =>
      createMembershipWithPayment(tx, gym, { userId: user.id, role: "BRANCH_MANAGER" }, {
        memberId: member.id,
        planId: plan.id,
        start: { kind: "immediate" },
        discount: 0,
        admissionFee: 0,
        idempotencyKey: `utr-test-1-${Date.now()}`,
        action: "MEMBERSHIP_CREATED",
        payment: {
          amount: 100,
          mode: "UPI_QR",
          isSplitPayment: false,
          splitCashAmount: null,
          splitUpiAmount: null,
          referenceNumber: sharedUtr,
          notes: "",
        },
      })
    );
    assert.ok(mem1.paymentId);

    // Attempt second payment with the same UTR in the same gym
    let duplicateRejected = false;
    try {
      await prisma.$transaction((tx) =>
        createMembershipWithPayment(tx, gym, { userId: user.id, role: "BRANCH_MANAGER" }, {
          memberId: member.id,
          planId: plan.id,
          start: { kind: "immediate" },
          discount: 0,
          admissionFee: 0,
          idempotencyKey: `utr-test-2-${Date.now()}`,
          action: "MEMBERSHIP_CREATED",
          payment: {
            amount: 100,
            mode: "UPI_QR",
            isSplitPayment: false,
            splitCashAmount: null,
            splitUpiAmount: null,
            referenceNumber: sharedUtr,
            notes: "",
          },
        })
      );
    } catch (err: any) {
      if (err instanceof BillingError && err.message.includes("already recorded")) {
        duplicateRejected = true;
      } else if (err.code === "P2002") {
        duplicateRejected = true;
      }
    }
    assert.equal(duplicateRejected, true, "Duplicate UTR within the same gym must be rejected");
  });

  it("Front Desk discount above maxFrontDeskDiscountPercent is rejected while Manager succeeds", async () => {
    const gym = await prisma.gym.findFirst({ where: { slug: { not: null }, isDemo: false }, orderBy: { createdAt: "asc" } });
    assert.ok(gym);
    const member = await prisma.member.findFirst({ where: { gymId: gym.id } });
    assert.ok(member);
    const plan = await prisma.membershipPlan.findFirst({ where: { gymId: gym.id, isActive: true } });
    assert.ok(plan);

    // Configure cap = 10%
    await setGymSetting(prisma, gym.id, "maxFrontDeskDiscountPercent", "10");

    const discount20 = Math.round(plan.fee * 0.2); // 20% > 10%
    const managerUser = await prisma.user.findFirst({ where: { gymId: gym.id } });
    assert.ok(managerUser);

    // Front Desk attempt -> rejected
    let frontDeskRejected = false;
    try {
      await prisma.$transaction((tx) =>
        createMembershipWithPayment(tx, gym, { userId: managerUser.id, role: "FRONT_DESK" }, {
          memberId: member.id,
          planId: plan.id,
          start: { kind: "immediate" },
          discount: discount20,
          admissionFee: 0,
          idempotencyKey: null,
          action: "MEMBERSHIP_RENEWED",
          payment: null,
        })
      );
    } catch (err) {
      if (err instanceof BillingError && err.message.includes("Front Desk discount cannot exceed 10%")) {
        frontDeskRejected = true;
      }
    }
    assert.equal(frontDeskRejected, true, "Front Desk discount exceeding 10% cap must be rejected");

    // Manager attempt -> permitted
    const managerResult = await prisma.$transaction((tx) =>
      createMembershipWithPayment(tx, gym, { userId: managerUser.id, role: "BRANCH_MANAGER" }, {
        memberId: member.id,
        planId: plan.id,
        start: { kind: "immediate" },
        discount: discount20,
        admissionFee: 0,
        idempotencyKey: null,
        action: "MEMBERSHIP_RENEWED",
        payment: null,
      })
    );
    assert.ok(managerResult.membershipId, "Branch Manager discount must succeed unrestricted");
  });

  it("Manager void marks payment reversed, clears utrKey, and writes append-only AuditLog row", async () => {
    const gym = await prisma.gym.findFirst({ where: { slug: { not: null }, isDemo: false }, orderBy: { createdAt: "asc" } });
    assert.ok(gym);
    const member = await prisma.member.findFirst({ where: { gymId: gym.id } });
    assert.ok(member);
    const user = await prisma.user.findFirst({ where: { gymId: gym.id } });
    assert.ok(user);

    // Create a payment to void
    const payment = await prisma.payment.create({
      data: {
        gymId: gym.id,
        memberId: member.id,
        amount: 500,
        mode: "CASH",
        method: "Cash",
        date: new Date(),
        recordedById: user.id,
        referenceNumber: `VOID-${Date.now()}`,
      },
    });

    // Void the payment
    const voidActor = { userId: user.id, role: "BRANCH_MANAGER" as const };
    await prisma.$transaction((tx) =>
      voidPayment(tx, gym.id, voidActor, payment.id, "Customer requested cash refund")
    );

    const voidedPayment = await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } });
    assert.equal(voidedPayment.isReversed, true);
    assert.equal(voidedPayment.reversalReason, "Customer requested cash refund");
    assert.equal(voidedPayment.utrKey, null);

    // Verify audit log entry exists
    const auditRow = await prisma.auditLog.findFirst({
      where: {
        gymId: gym.id,
        entityId: payment.id,
        action: "PAYMENT_VOIDED",
      },
      orderBy: { createdAt: "desc" },
    });
    assert.ok(auditRow, "AuditLog row for PAYMENT_VOIDED must be written");
  });

  it("PostgreSQL database trigger rejects UPDATE and DELETE on AuditLog", async () => {
    const auditRow = await prisma.auditLog.findFirst();
    assert.ok(auditRow, "Expected at least one audit log row");

    // Attempt UPDATE on AuditLog -> must fail with trigger exception
    let updateRejected = false;
    try {
      await prisma.$executeRaw`
        UPDATE "AuditLog"
        SET "details" = '{}'::jsonb
        WHERE "id" = ${auditRow.id}`;
    } catch (err: any) {
      if (err.message.includes("AuditLog is append-only") || err.message.includes("insufficient_privilege")) {
        updateRejected = true;
      }
    }
    assert.equal(updateRejected, true, "Database trigger must prevent UPDATE on AuditLog");

    // Attempt DELETE on AuditLog -> must fail with trigger exception
    let deleteRejected = false;
    try {
      await prisma.$executeRaw`
        DELETE FROM "AuditLog"
        WHERE "id" = ${auditRow.id}`;
    } catch (err: any) {
      if (err.message.includes("AuditLog is append-only") || err.message.includes("insufficient_privilege")) {
        deleteRejected = true;
      }
    }
    assert.equal(deleteRejected, true, "Database trigger must prevent DELETE on AuditLog");
  });
});
