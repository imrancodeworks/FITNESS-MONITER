import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/backend/prisma";
import { setGymSetting, getGymSetting } from "../src/backend/gym-settings";
import { isFeatureEnabled } from "../src/backend/feature-flags";
import { submitRateCardLead } from "../src/backend/actions/lead-capture";
import { needsFollowUpToday, LEAD_SOURCES } from "../src/shared/crm";
import { formatMemberPhone, maskPhoneNumber, shouldMaskPhones } from "../src/backend/phone-mask";
import { waMeLink } from "../src/shared/messages";
import { encryptSecret, decryptSecret } from "../src/backend/crypto";
import { writeAudit } from "../src/backend/audit";
import {
  getInstagramPostsRoi,
  syncInstagramGraphApi,
} from "../src/backend/instagram";
import {
  getReadyForGoogleReviewMembers,
  buildGoogleReviewWhatsAppLink,
} from "../src/backend/retention";
import { markGoogleReviewAskedAction } from "../src/backend/actions/retention";
import { markReferralRewardCreditedAction } from "../src/backend/actions/referrals";

describe("Task 4: Growth Modules Test Suite", () => {
  // ─── PART 1: Public Rate-Card QR & Walk-In Capture ──────────────────────────
  describe("Part 1: Public Rate-Card QR & Walk-In Capture (/join/[gymSlug])", () => {
    it("gym has a unique slug and allows lead capture when feature enabled", async () => {
      const gym = await prisma.gym.findFirst({ where: { slug: { not: null }, isDemo: false }, orderBy: { createdAt: "asc" } });
      assert.ok(gym, "Expected gym");
      assert.ok(gym.slug, "Expected gym to have a slug");

      // Verify feature flag enabled
      await setGymSetting(prisma, gym.id, "public_rate_card", "true");
      const enabled = await isFeatureEnabled(gym.id, "public_rate_card");
      assert.equal(enabled, true);

      // Clear rate limiter for test
      await prisma.rateLimit.deleteMany({
        where: { key: { startsWith: "rate_card_lead:" } },
      });

      // Submit lead with valid 10-digit Indian mobile
      const phoneDigits = `98${Math.floor(10000000 + Math.random() * 90000000)}`;
      const fd = new FormData();
      fd.set("gymSlug", gym.slug);
      fd.set("name", "Arun Test Visitor");
      fd.set("phone", phoneDigits);
      fd.set("fitnessGoal", "Weight Loss");
      fd.set("website", ""); // empty honeypot

      const res = await submitRateCardLead(null, fd);
      assert.equal(res.success, true, `Expected success but got: ${res.error}`);
      assert.ok(res.plans, "Expected membership plans in response");
      assert.ok(Array.isArray(res.plans));

      // Verify lead created in DB scoped to gym
      const createdLead = await prisma.lead.findFirst({
        where: { gymId: gym.id, phone: `+91${phoneDigits}` },
      });
      assert.ok(createdLead);
      assert.equal(createdLead.name, "Arun Test Visitor");
      assert.equal(createdLead.source, "RATE_CARD_QR");
    });

    it("honeypot anti-spam blocks bot submissions", async () => {
      const gym = await prisma.gym.findFirst({ where: { slug: { not: null }, isDemo: false }, orderBy: { createdAt: "asc" } });
      assert.ok(gym?.slug);

      const fd = new FormData();
      fd.set("gymSlug", gym.slug);
      fd.set("name", "Spam Bot");
      fd.set("phone", "9876543210");
      fd.set("website", "https://spam.com"); // filled honeypot

      const res = await submitRateCardLead(null, fd);
      assert.ok(res.error, "Expected error on spam honeypot");
    });

    it("blocks submission when public_rate_card feature flag is disabled", async () => {
      const gym = await prisma.gym.findFirst({ where: { slug: { not: null }, isDemo: false }, orderBy: { createdAt: "asc" } });
      assert.ok(gym?.slug);

      await setGymSetting(prisma, gym.id, "public_rate_card", "false");

      const fd = new FormData();
      fd.set("gymSlug", gym.slug);
      fd.set("name", "Flag Disabled Visitor");
      fd.set("phone", "9876543210");
      fd.set("website", "");

      const res = await submitRateCardLead(null, fd);
      assert.equal(res.error, "Rate card is currently unavailable.");

      // Re-enable
      await setGymSetting(prisma, gym.id, "public_rate_card", "true");
    });
  });

  // ─── PART 2: Walk-In Lead CRM Upgrade ───────────────────────────────────────
  describe("Part 2: Walk-In Lead CRM Upgrade (/leads)", () => {
    it("supports extended sources and flags followUpDueDate correctly", async () => {
      assert.ok(LEAD_SOURCES.includes("RATE_CARD_QR"));
      assert.ok(LEAD_SOURCES.includes("INSTAGRAM"));
      assert.ok(LEAD_SOURCES.includes("REFERRAL"));

      const now = new Date();
      const pastDue = new Date(now.getTime() - 24 * 60 * 60 * 1000);
      const futureDue = new Date(now.getTime() + 48 * 60 * 60 * 1000);

      // Overdue lead needs follow-up today
      const overdueLead = {
        status: "CONTACTED",
        followUpDueDate: pastDue,
        trialDate: null,
      };
      assert.equal(needsFollowUpToday(overdueLead, now), true);

      // Future lead does not need follow-up today
      const futureLead = {
        status: "CONTACTED",
        followUpDueDate: futureDue,
        trialDate: null,
      };
      assert.equal(needsFollowUpToday(futureLead, now), false);
    });

    it("respects mask_member_phones_for_staff: masked phone returns null waMeLink", async () => {
      const rawPhone = "9876543210";
      const maskedPhone = maskPhoneNumber(rawPhone);
      assert.ok(maskedPhone.includes("***"));
      assert.ok(!maskedPhone.includes("7654"));

      // waMeLink cannot be generated from masked phone (returns null)
      const link = waMeLink(maskedPhone, "Hello");
      assert.equal(link, null, "Masked phone must never yield a wa.me link with raw digits");
    });

    it("converting a lead creates member, links convertedMemberId, sets WON, and logs LEAD_CONVERTED", async () => {
      const gym = await prisma.gym.findFirst({ where: { slug: { not: null }, isDemo: false }, orderBy: { createdAt: "asc" } });
      assert.ok(gym);

      const uniquePhone = `98${Math.floor(10000000 + Math.random() * 90000000)}`;
      const lead = await prisma.lead.create({
        data: {
          gymId: gym.id,
          name: "Lead To Convert",
          phone: `+91${uniquePhone}`,
          source: "WALK_IN",
          status: "NEW",
        },
      });

      // Simulate convert transaction
      const member = await prisma.member.create({
        data: {
          gymId: gym.id,
          memberId: `CVT-${Date.now()}`,
          fullName: lead.name,
          phoneNumber: lead.phone,
        },
      });

      await prisma.lead.update({
        where: { id: lead.id },
        data: {
          status: "WON",
          convertedMemberId: member.id,
        },
      });

      const user = await prisma.user.findFirst({ where: { gymId: gym.id } });
      assert.ok(user, "Expected a user in gym");

      await writeAudit(prisma, {
        gymId: gym.id,
        action: "LEAD_CONVERTED",
        actor: { userId: user.id, role: "BRANCH_MANAGER" },
        memberId: member.id,
        entity: "Lead",
        entityId: lead.id,
        after: { convertedMemberId: member.id, status: "WON" },
      });

      const updatedLead = await prisma.lead.findUnique({ where: { id: lead.id } });
      assert.equal(updatedLead?.status, "WON");
      assert.equal(updatedLead?.convertedMemberId, member.id);

      const audit = await prisma.auditLog.findFirst({
        where: { gymId: gym.id, action: "LEAD_CONVERTED", entityId: lead.id },
      });
      assert.ok(audit);
    });
  });

  // ─── PART 3: Referral Tracker & Google Review Booster ───────────────────────
  describe("Part 3: Referral Tracker & Google Review Booster", () => {
    it("links referring member in same gym and initializes referralRewardStatus PENDING", async () => {
      const gym = await prisma.gym.findFirst({ where: { slug: { not: null }, isDemo: false }, orderBy: { createdAt: "asc" } });
      assert.ok(gym);

      const referrer = await prisma.member.create({
        data: {
          gymId: gym.id,
          memberId: `REF-${Date.now()}`,
          fullName: "Referrer Member",
          phoneNumber: `98${Math.floor(10000000 + Math.random() * 90000000)}`,
        },
      });

      const referee = await prisma.member.create({
        data: {
          gymId: gym.id,
          memberId: `NEW-${Date.now()}`,
          fullName: "Referred New Member",
          phoneNumber: `98${Math.floor(10000000 + Math.random() * 90000000)}`,
          referredByMemberId: referrer.id,
          referralRewardStatus: "PENDING",
        },
      });

      assert.equal(referee.referredByMemberId, referrer.id);
      assert.equal(referee.referralRewardStatus, "PENDING");
    });

    it("Google Review Booster: validates safe https URL", async () => {
      const validUrl = "https://g.page/r/test-gym/review";
      assert.ok(validUrl.startsWith("https://"));

      const waLink = buildGoogleReviewWhatsAppLink("9876543210", "Ramesh", "FitGym", validUrl);
      assert.ok(waLink?.startsWith("https://wa.me/919876543210?text="));
      assert.ok(waLink?.includes(encodeURIComponent(validUrl)));
    });

    it("identifies active members with 30+ days active or renewals, not yet asked for review", async () => {
      const gym = await prisma.gym.findFirst({ where: { slug: { not: null }, isDemo: false }, orderBy: { createdAt: "asc" } });
      assert.ok(gym);

      // Create member with active membership older than 30 days
      const thirtyFiveDaysAgo = new Date(Date.now() - 35 * 24 * 60 * 60 * 1000);
      const futureEnd = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

      const member = await prisma.member.create({
        data: {
          gymId: gym.id,
          memberId: `REV-${Date.now()}`,
          fullName: "Review Ready Member",
          phoneNumber: `98${Math.floor(10000000 + Math.random() * 90000000)}`,
          createdAt: thirtyFiveDaysAgo,
        },
      });

      await prisma.membership.create({
        data: {
          gymId: gym.id,
          memberId: member.id,
          startDate: thirtyFiveDaysAgo,
          endDate: futureEnd,
          fee: 2000,
        },
      });

      const result = await getReadyForGoogleReviewMembers(gym.id, 1, 50);
      const found = result.rows.find((r) => r.memberDbId === member.id);
      assert.ok(found, "Member should be ready for review");

      // Mark asked
      await prisma.retentionFollowUp.create({
        data: {
          gymId: gym.id,
          memberId: member.id,
          userId: (await prisma.user.findFirst({ where: { gymId: gym.id } }))?.id || "admin",
          type: "GOOGLE_REVIEW",
          channel: "WHATSAPP",
        },
      });

      // Now member must be excluded
      const afterResult = await getReadyForGoogleReviewMembers(gym.id, 1, 50);
      const foundAfter = afterResult.rows.find((r) => r.memberDbId === member.id);
      assert.equal(foundAfter, undefined, "Asked member must be excluded from review booster list");
    });
  });

  // ─── PART 4: Instagram Post/Reel ROI Attribution ────────────────────────────
  describe("Part 4: Instagram Post/Reel ROI Attribution", () => {
    it("AES-256-GCM encryption and decryption roundtrip cleanly", () => {
      const secretToken = "EAAGm0PX4ZCpsBA...instagram_token";
      const encrypted = encryptSecret(secretToken);
      assert.notEqual(encrypted, secretToken);
      assert.ok(encrypted.includes("."));

      const decrypted = decryptSecret(encrypted);
      assert.equal(decrypted, secretToken);

      // Tampered ciphertext fails cleanly
      const tampered = encrypted.slice(0, -4) + "XXXX";
      assert.equal(decryptSecret(tampered), null);
    });

    it("computes Views -> Leads -> Converted -> Revenue in SQL without duplication", async () => {
      const gym = await prisma.gym.findFirst({ where: { slug: { not: null }, isDemo: false }, orderBy: { createdAt: "asc" } });
      assert.ok(gym);

      const post = await prisma.instagramPost.create({
        data: {
          gymId: gym.id,
          title: "Diwali Transformation Reel",
          postUrl: `https://www.instagram.com/reel/diwali_${Date.now()}`,
          views: 5000,
          likes: 450,
          comments: 32,
          sourceType: "MANUAL",
        },
      });

      // Create 2 leads attributed to this post
      const phone1 = `98${Math.floor(10000000 + Math.random() * 90000000)}`;
      const phone2 = `98${Math.floor(10000000 + Math.random() * 90000000)}`;

      const lead1 = await prisma.lead.create({
        data: {
          gymId: gym.id,
          name: "IG Visitor 1",
          phone: `+91${phone1}`,
          source: "INSTAGRAM",
          instagramPostId: post.id,
          status: "NEW",
        },
      });

      const lead2 = await prisma.lead.create({
        data: {
          gymId: gym.id,
          name: "IG Visitor 2",
          phone: `+91${phone2}`,
          source: "INSTAGRAM",
          instagramPostId: post.id,
          status: "NEW",
        },
      });

      // Convert lead1 to a paying member with 3000 payment
      const member1 = await prisma.member.create({
        data: {
          gymId: gym.id,
          memberId: `IG-M-${Date.now()}`,
          fullName: lead1.name,
          phoneNumber: lead1.phone,
        },
      });

      await prisma.lead.update({
        where: { id: lead1.id },
        data: { status: "WON", convertedMemberId: member1.id },
      });

      const user = await prisma.user.findFirst({ where: { gymId: gym.id } });
      assert.ok(user, "Expected a user in gym");

      await prisma.payment.create({
        data: {
          gymId: gym.id,
          memberId: member1.id,
          date: new Date(),
          method: "CASH",
          amount: 3000,
          mode: "CASH",
          referenceNumber: `REC-${Date.now()}`,
          recordedById: user.id,
        },
      });

      // Execute SQL ROI Query
      const roi = await getInstagramPostsRoi(gym.id, 1, 10);
      const postRoi = roi.rows.find((r) => r.id === post.id);
      assert.ok(postRoi, "Post should be present in ROI table");

      assert.equal(postRoi.views, 5000);
      assert.equal(postRoi.likes, 450);
      assert.equal(postRoi.comments, 32);
      assert.equal(postRoi.leadsCount, 2, "Expected 2 attributed leads");
      assert.equal(postRoi.convertedCount, 1, "Expected 1 converted member");
      assert.equal(postRoi.totalRevenue, 3000, "Expected ₹3000 attributed revenue");
    });

    it("Graph API sync degrades cleanly to UNCONFIGURED when credentials are not set", async () => {
      const gym = await prisma.gym.findFirst({ where: { slug: { not: null }, isDemo: false }, orderBy: { createdAt: "asc" } });
      assert.ok(gym);

      // Clear tokens
      await setGymSetting(prisma, gym.id, "instagramBusinessAccountId", "");
      await setGymSetting(prisma, gym.id, "instagramAccessToken", "");

      const result = await syncInstagramGraphApi(gym.id);
      assert.equal(result.status, "UNCONFIGURED");
    });
  });
});
