import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/backend/prisma";
import {
  isFeatureEnabled,
  guardFeatureForApi,
  assertFeatureForAction,
} from "../src/backend/feature-flags";
import { setGymSetting } from "../src/backend/gym-settings";
import { signReceiptToken, verifyReceiptToken } from "../src/backend/receipt-link";
import { renderReceiptHtml } from "../src/backend/receipt";
import { requestIp } from "@/backend/devices";

describe("Feature Flags, Biometric & Receipt Security", () => {
  it("Disabled feature flag guards reject API access with 403 and block Server Actions", async () => {
    const gym = await prisma.gym.findFirst({ where: { slug: { not: null }, isDemo: false }, orderBy: { createdAt: "asc" } });
    assert.ok(gym, "Expected a gym");

    // Disable leads_board
    await setGymSetting(prisma, gym.id, "leads_board", "false");

    const enabled = await isFeatureEnabled(gym.id, "leads_board");
    assert.equal(enabled, false, "leads_board must be reported disabled");

    const apiGuard = await guardFeatureForApi(gym.id, "leads_board");
    assert.ok(apiGuard, "API guard must return a response object when disabled");
    assert.equal(apiGuard.status, 403, "API guard must return HTTP 403");

    await assert.rejects(
      async () => {
        await assertFeatureForAction(gym.id, "leads_board");
      },
      (err: any) => err.message.includes("leads_board is disabled")
    );

    // Re-enable leads_board
    await setGymSetting(prisma, gym.id, "leads_board", "true");
    assert.equal(await isFeatureEnabled(gym.id, "leads_board"), true);
    assert.equal(await guardFeatureForApi(gym.id, "leads_board"), null);
  });

  it("Forged public receipt token is strictly rejected, while authentic token verifies", () => {
    // Forged or manipulated tokens must return null
    assert.equal(verifyReceiptToken("invalid-token-12345"), null);
    assert.equal(verifyReceiptToken(""), null);
    assert.equal(verifyReceiptToken("eyJhbGciOiJIUzI1NiJ9.e30.fake_signature"), null);

    // Authentic signed token
    const testPaymentId = "pay-authentic-uuid-test";
    const validToken = signReceiptToken(testPaymentId);
    assert.ok(validToken && validToken.length > 20);

    const verified = verifyReceiptToken(validToken);
    assert.equal(verified, testPaymentId, "Valid signed receipt token must resolve payment ID");
  });

  it("HTML receipt output strictly entity-escapes XSS payloads in all interpolated fields", async () => {
    const gym = await prisma.gym.findFirst({ where: { slug: { not: null }, isDemo: false }, orderBy: { createdAt: "asc" } });
    assert.ok(gym);
    const member = await prisma.member.findFirst({ where: { gymId: gym.id } });
    assert.ok(member);

    const xss = "<script>alert('xss')</script><img src=x onerror=alert(1)>\" onload=\"evil()";
    const maliciousGym = {
      ...gym,
      name: `Fit Gym ${xss}`,
      address: `123 Main St ${xss}`,
      email: `gym@test.com"${xss}`,
      phone: `9999999999${xss}`,
      gstin: `33AAAAA0000A1Z5${xss}`,
      city: `Chennai${xss}`,
      state: `Tamil Nadu${xss}`,
      pincode: `600041${xss}`,
    };

    const maliciousPayment: any = {
      id: "pay-xss-test",
      gymId: gym.id,
      memberId: member.id,
      amount: 1500,
      taxPercent: 18,
      cgstAmount: 114.41,
      sgstAmount: 114.41,
      date: new Date(),
      mode: "CASH",
      isSplitPayment: false,
      splitCashAmount: null,
      splitUpiAmount: null,
      referenceNumber: `REF${xss}`,
      notes: `Notes with ${xss}`,
      sacCode: `SAC${xss}`,
      isReversed: false,
      reversalReason: `Reason ${xss}`,
      member: {
        ...member,
        fullName: `Jane Doe ${xss}`,
        memberId: `M001${xss}`,
        phoneNumber: "9876543210",
        emailAddress: `jane@example.com"${xss}`,
      },
      recordedBy: { name: `Staff ${xss}` },
      allocations: [
        {
          amount: 1500,
          membership: {
            id: "mem-xss-1",
            gymId: gym.id,
            memberId: member.id,
            planId: null,
            startDate: new Date(),
            endDate: new Date(),
            fee: 1500,
            admissionFee: 0,
            discount: 0,
            createdAt: new Date(),
            updatedAt: new Date(),
            plan: {
              id: "plan-1",
              name: `Plan ${xss}`,
              fee: 1500,
              gymId: gym.id,
              isActive: true,
              durationMonths: 1,
              durationDays: null,
              order: 0,
              createdAt: new Date(),
              updatedAt: new Date(),
            },
          },
        },
      ],
      ptPackage: null,
    };

    const receiptHtml = renderReceiptHtml({
      gym: maliciousGym,
      payment: maliciousPayment,
      footer: `Terms & Conditions ${xss}`,
      embed: false,
      variant: "staff",
    });

    // Verify no executable unescaped tags exist
    const dangerousTags = ["<script", "<img", "<iframe", "<svg", "<object", "<embed"];
    for (const tag of dangerousTags) {
      assert.equal(
        receiptHtml.toLowerCase().includes(tag),
        false,
        `HTML receipt must not contain raw '${tag}'`
      );
    }

    // Verify entity-escaped payload is present safely
    assert.ok(
      receiptHtml.includes("&lt;script&gt;alert(&#39;xss&#39;)&lt;/script&gt;"),
      "Payload must be safely entity-escaped"
    );

    const maskedReceiptHtml = renderReceiptHtml({
      gym: maliciousGym,
      payment: maliciousPayment,
      footer: "Receipt footer",
      embed: true,
      variant: "staff",
      maskMemberPhone: true,
    });
    assert.equal(maskedReceiptHtml.includes("9876543210"), false);
    assert.ok(maskedReceiptHtml.includes("••••••3210"));
  });

  it("Client IP helper strictly resolves client IP behind trusted proxy and resists spoofed headers", () => {
    // When 1 trusted hop is configured, the last hop in X-Forwarded-For is the client
    const headersMock = new Headers({
      "x-forwarded-for": "203.0.113.195, 198.51.100.17",
    });

    const resolved = requestIp(headersMock);
    assert.ok(resolved, "Client IP must be resolved");
    // Under TRUSTED_PROXY_HOPS=1, picks the hop closest to the proxy
    assert.equal(resolved, "198.51.100.17", "Must extract client IP rather than attacker-prepended spoofed IP");
  });
});
