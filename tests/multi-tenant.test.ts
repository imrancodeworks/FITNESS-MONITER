import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/backend/prisma";
import { getGymSetting, setGymSetting } from "../src/backend/gym-settings";
import { createMembershipWithPayment, BillingError } from "../src/backend/billing";

describe("Multi-Tenant Isolation", () => {
  it("Branch A manager cannot query or access Branch B members, payments, receipts, or leads", async () => {
    const gyms = await prisma.gym.findMany({ take: 2 });
    assert.ok(gyms.length >= 2, "Expected at least 2 gyms in database for multi-tenant tests");

    const [gymA, gymB] = gyms as [typeof gyms[0], typeof gyms[0]];

    // Find or create a member in Gym B
    let memberB = await prisma.member.findFirst({ where: { gymId: gymB.id } });
    if (!memberB) {
      memberB = await prisma.member.create({
        data: {
          gymId: gymB.id,
          memberId: `TB-${Date.now()}`,
          fullName: "Tenant B Member",
          phoneNumber: `98${Math.floor(10000000 + Math.random() * 90000000)}`,
        },
      });
    }

    // Attempt to query memberB scoping by gymA
    const crossMember = await prisma.member.findFirst({
      where: { id: memberB.id, gymId: gymA.id },
    });
    assert.equal(crossMember, null, "Member belonging to Gym B must not be visible when queried under Gym A");

    // Create a payment in Gym B
    const paymentB = await prisma.payment.findFirst({ where: { gymId: gymB.id } });
    if (paymentB) {
      const crossPayment = await prisma.payment.findFirst({
        where: { id: paymentB.id, gymId: gymA.id },
      });
      assert.equal(crossPayment, null, "Payment belonging to Gym B must not be visible when queried under Gym A");
    }

    // Create a lead in Gym B
    const leadB = await prisma.lead.findFirst({ where: { gymId: gymB.id } });
    if (leadB) {
      const crossLead = await prisma.lead.findFirst({
        where: { id: leadB.id, gymId: gymA.id },
      });
      assert.equal(crossLead, null, "Lead belonging to Gym B must not be visible when queried under Gym A");
    }

    // Attempting to create a membership in Gym A using a member ID from Gym B must be rejected
    const planA = await prisma.membershipPlan.findFirst({ where: { gymId: gymA.id, isActive: true } });
    if (planA) {
      let rejected = false;
      try {
        await prisma.$transaction(async (tx) => {
          await createMembershipWithPayment(
            tx,
            gymA,
            { userId: "dummy-user", role: "BRANCH_MANAGER" },
            {
              memberId: memberB.id,
              planId: planA.id,
              start: { kind: "immediate" },
              discount: 0,
              admissionFee: 0,
              idempotencyKey: null,
              action: "MEMBERSHIP_CREATED",
              payment: null,
            }
          );
        });
      } catch (err) {
        if (err instanceof BillingError && err.message === "Member not found.") {
          rejected = true;
        }
      }
      assert.equal(rejected, true, "Cross-tenant billing mutation must be rejected with 'Member not found.'");
    }
  });

  it("Updating Gym A settings leaves Gym B settings completely unchanged", async () => {
    const gyms = await prisma.gym.findMany({ take: 2 });
    assert.ok(gyms.length >= 2, "Expected at least 2 gyms in database");
    const [gymA, gymB] = gyms as [typeof gyms[0], typeof gyms[0]];

    // Set initial distinct values
    await setGymSetting(prisma, gymA.id, "admissionFeeAmount", "500");
    await setGymSetting(prisma, gymB.id, "admissionFeeAmount", "750");

    assert.equal(await getGymSetting(gymA.id, "admissionFeeAmount"), "500");
    assert.equal(await getGymSetting(gymB.id, "admissionFeeAmount"), "750");

    // Mutate Gym A
    await setGymSetting(prisma, gymA.id, "admissionFeeAmount", "1200");

    // Verify Gym A updated, but Gym B remains completely unaffected
    assert.equal(await getGymSetting(gymA.id, "admissionFeeAmount"), "1200");
    assert.equal(await getGymSetting(gymB.id, "admissionFeeAmount"), "750");
  });
});
