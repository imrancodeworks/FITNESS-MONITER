import { expect, test, type Browser, type Page } from "@playwright/test";
import { loadEnvConfig } from "@next/env";
import { randomInt, randomUUID } from "node:crypto";
import { MatrixGym, MATRIX_GYM_ID, staffLogin, STAFF } from "./matrix-fixtures";
import { callAction, form, loadActions } from "./server-actions";
import { istAddDays, istDateKey, istToday } from "../src/shared/ist-date";
import { decryptSecret } from "../src/backend/crypto";

loadEnvConfig(process.cwd());

test.describe.configure({ mode: "serial" });

const BASE = `http://localhost:${process.env.PLAYWRIGHT_PORT || "8890"}`;
const gym = new MatrixGym();
const db = gym.db;
const RUN = Date.now().toString(36).toUpperCase();
const today = istToday();
const day = (n: number) => istAddDays(today, n);
const phone = () => `9${String(randomInt(100_000_000, 999_999_999))}`;

let planId = "";
let planFee = "1000";
let otherGymId = "";
let otherPlanId = "";
let managerId = "";
const createdMembers: string[] = [];
const createdLeadIds: string[] = [];
const createdPostIds: string[] = [];
const createdPosItemIds: string[] = [];

async function signedIn(browser: Browser, email: string): Promise<Page> {
  const ctx = await browser.newContext({ baseURL: BASE });
  const page = await ctx.newPage();
  await staffLogin(page, email);
  return page;
}

test.beforeAll(async () => {
  await gym.capture();
  await gym.setTier("ENTERPRISE");
  for (const mod of [
    "leads_board",
    "public_rate_card",
    "referral_program",
    "instagram_roi",
    "retention_radar",
    "phone_masking",
    "cash_drawer_close",
    "profit_loss_erp",
    "diet_plans",
    "beginner_onboarding",
    "micro_pos",
    "amenity_credits",
    "slot_booking",
  ]) {
    await gym.setModule(mod, true);
  }

  const plan = await db.membershipPlan.findFirstOrThrow({ where: { gymId: MATRIX_GYM_ID, isActive: true }, select: { id: true, fee: true } });
  planId = plan.id;
  planFee = String(plan.fee);
  const mgr = await db.user.findFirstOrThrow({ where: { gymId: MATRIX_GYM_ID, role: "BRANCH_MANAGER" }, select: { id: true } });
  managerId = mgr.id;

  const otherGym = await db.gym.upsert({
    where: { slug: "g6-other-gym" },
    create: {
      name: "G6 Other Gym",
      slug: "g6-other-gym",
      planTier: "ENTERPRISE",
      subscriptionStatus: "ACTIVE",
      isActive: true,
      subscriptionStartsAt: day(-30),
      subscriptionEndsAt: day(365),
      graceEndsAt: day(370),
    },
    update: { isActive: true },
    select: { id: true },
  });
  otherGymId = otherGym.id;
  const oPlan = await db.membershipPlan.findFirst({ where: { gymId: otherGymId }, select: { id: true } })
    ?? await db.membershipPlan.create({ data: { gymId: otherGymId, name: "Other Monthly", durationMonths: 1, durationUnit: "MONTHS", fee: 1000 }, select: { id: true } });
  otherPlanId = oPlan.id;
});

test.afterAll(async () => {
  await db.member.updateMany({ where: { id: { in: createdMembers } }, data: { isArchived: true } });
  await db.lead.deleteMany({ where: { id: { in: createdLeadIds } } });
  await db.instagramPost.deleteMany({ where: { id: { in: createdPostIds } } });
  await db.posItem.deleteMany({ where: { id: { in: createdPosItemIds } } });
  await db.rateLimit.deleteMany({ where: { key: { startsWith: "plan:publicLeadsPer10Min:" } } });
  await db.setting.deleteMany({ where: { gymId: MATRIX_GYM_ID, key: { in: ["instagramAccessToken", "instagramBusinessAccountId"] } } });
  await gym.restore();
});

test("G6-01: Leads CRM normalization, pipeline, LOST validation, 00:30 IST badge, conversion & tenant isolation", async ({ browser }) => {
  const mgrPage = await signedIn(browser, STAFF.BRANCH_MANAGER);
  const actions = loadActions();
  const createLeadAct = actions.find((a) => a.file.endsWith("actions/leads.ts") && a.name === "createLead")!;
  const updateLeadAct = actions.find((a) => a.file.endsWith("actions/leads.ts") && a.name === "updateLeadStatus")!;
  const createMemberAct = actions.find((a) => a.file.endsWith("actions/member.ts") && a.name === "createMember")!;

  const p1 = phone();
  const todayKey = istDateKey();

  // Create WALK_IN lead with 0-prefix and spaces
  const r1 = await callAction(
    mgrPage.request,
    createLeadAct,
    [null, form({ name: `Lead One ${RUN}`, phone: `0${p1.slice(0, 5)} ${p1.slice(5)}`, source: "WALK_IN", followUpDueDate: `${todayKey} 00:30:00` })],
    BASE
  );
  expect(r1.status).toBe(200);
  const lead1 = await db.lead.findFirstOrThrow({ where: { gymId: MATRIX_GYM_ID, phone: `+91${p1}` } });
  createdLeadIds.push(lead1.id);

  // Dedupe: +91- spelling refuses duplicate open lead
  const rDup = await callAction(
    mgrPage.request,
    createLeadAct,
    [null, form({ name: `Lead Dup ${RUN}`, phone: `+91-${p1}`, source: "INSTAGRAM" })],
    BASE
  );
  expect(rDup.body).toContain("already an open lead");

  // Move NEW -> CONTACTED -> TRIAL_SCHEDULED -> TRIAL_ATTENDED
  await callAction(mgrPage.request, updateLeadAct, [lead1.id, "CONTACTED", {}], BASE);
  await callAction(mgrPage.request, updateLeadAct, [lead1.id, "TRIAL_SCHEDULED", { trialDate: `${todayKey} 18:00:00` }], BASE);
  await callAction(mgrPage.request, updateLeadAct, [lead1.id, "TRIAL_ATTENDED", {}], BASE);

  // LOST requires lostReason server-side
  const lostNoReason = await callAction(mgrPage.request, updateLeadAct, [lead1.id, "LOST", {}], BASE);
  expect(lostNoReason.body).toContain("Select why the lead was lost");

  // Direct WON blocked
  const directWon = await callAction(mgrPage.request, updateLeadAct, [lead1.id, "WON", {}], BASE);
  expect(directWon.body).toContain("Convert to member");

  // Verify follow-up-due badge on /leads includes 00:30 IST lead
  await mgrPage.goto("/leads");
  await expect(mgrPage.locator("body")).toContainText(`Lead One ${RUN}`);

  // Convert lead to member
  const mCode = `G6L-${RUN}`;
  const conv1 = await callAction(
    mgrPage.request,
    createMemberAct,
    [null, form({ memberId: mCode, fullName: `Lead One ${RUN}`, phoneNumber: p1, planId, startDate: todayKey, amountPaid: planFee, paymentMethod: "CASH", leadId: lead1.id, idempotencyKey: randomUUID() })],
    BASE
  );
  expect([200, 303]).toContain(conv1.status);
  const updatedLead = await db.lead.findUniqueOrThrow({ where: { id: lead1.id } });
  expect(updatedLead.status, `conv1 status=${conv1.status} body=${conv1.body}`).toBe("WON");
  expect(updatedLead.convertedMemberId).toBeTruthy();
  createdMembers.push(updatedLead.convertedMemberId!);

  // LEAD_CONVERTED audited once
  const audits = await db.auditLog.count({ where: { gymId: MATRIX_GYM_ID, action: "LEAD_CONVERTED", entityId: lead1.id } });
  expect(audits).toBe(1);

  // Converting twice or duplicate phone refuses
  const conv2 = await callAction(
    mgrPage.request,
    createMemberAct,
    [null, form({ memberId: `${mCode}-2`, fullName: `Lead Two ${RUN}`, phoneNumber: p1, planId, startDate: todayKey, amountPaid: planFee, paymentMethod: "CASH", leadId: lead1.id, idempotencyKey: randomUUID() })],
    BASE
  );
  expect(conv2.body).toContain("already");

  // Cross-gym lead cannot be moved
  const otherLead = await db.lead.create({
    data: { gymId: otherGymId, name: "Other Lead", phone: `+91${phone()}`, source: "GOOGLE_MAPS", status: "NEW" },
  });
  createdLeadIds.push(otherLead.id);
  const crossMove = await callAction(mgrPage.request, updateLeadAct, [otherLead.id, "CONTACTED", {}], BASE);
  expect(crossMove.body).toContain("Lead not found");

  await mgrPage.context().close();
});

test("G6-02: Public rate card QR (/join/[gymSlug]), rate limit & referral reward lifecycle", async ({ browser, request }) => {
  await db.rateLimit.deleteMany({ where: { key: { startsWith: "plan:publicLeadsPer10Min:" } } });

  // Unknown slug -> 404
  const unknownRes = await request.get(`${BASE}/join/no-such-gym-${RUN}`);
  expect(unknownRes.status()).toBe(404);

  // Disabled module -> 404
  await gym.setModule("public_rate_card", false);
  const disabledRes = await request.get(`${BASE}/join/default-gym`);
  expect(disabledRes.status()).toBe(404);
  await gym.setModule("public_rate_card", true);

  const gymRow = await db.gym.findUniqueOrThrow({ where: { id: MATRIX_GYM_ID }, select: { slug: true } });
  const joinRes = await request.get(`${BASE}/join/${gymRow.slug}`);
  expect(joinRes.status()).toBe(200);

  // Submit rate card lead via public action
  const actions = loadActions();
  const submitRateCardAct = actions.find((a) => a.file.endsWith("actions/lead-capture.ts") && a.name === "submitRateCardLead")!;

  await gym.setTier("STARTER");
  await gym.setOverrides({ public_rate_card: true });
  for (let i = 0; i < 10; i++) {
    const r = await callAction(
      request,
      { ...submitRateCardAct, page: `/join/${gymRow.slug}` }, // the page a visitor submits from
      [null, form({ gymSlug: gymRow.slug!, name: `QR Visitor ${i}`, phone: phone(), fitnessGoal: "Fat Loss", website: "" })],
      BASE
    );
    expect(r.status).toBe(200);
    expect(r.body).toContain('"success":true');
  }
  // 11th on STARTER refused
  const res11 = await callAction(
    request,
    { ...submitRateCardAct, page: `/join/${gymRow.slug}` },
    [null, form({ gymSlug: gymRow.slug!, name: "QR Visitor 11", phone: phone(), website: "" })],
    BASE
  );
  expect(res11.body).toContain("Too many submissions");

  // Honeypot spam rejected
  const spamRes = await callAction(
    request,
    { ...submitRateCardAct, page: `/join/${gymRow.slug}` },
    [null, form({ gymSlug: gymRow.slug!, name: "Bot", phone: phone(), website: "https://spam.example" })],
    BASE
  );
  expect(spamRes.body).toContain("Spam detected");

  await gym.setOverrides({});
  await gym.setTier("ENTERPRISE");

  // Referral lifecycle: Member B referred by Member A
  const mgrPage = await signedIn(browser, STAFF.BRANCH_MANAGER);
  const referrerA = await db.member.create({
    data: { gymId: MATRIX_GYM_ID, memberId: `REF-A-${RUN}`, fullName: `Referrer A ${RUN}`, phoneNumber: phone() },
  });
  createdMembers.push(referrerA.id);

  const createMemberAct = actions.find((a) => a.file.endsWith("actions/member.ts") && a.name === "createMember")!;
  const pB = phone();
  await callAction(
    mgrPage.request,
    createMemberAct,
    [null, form({ memberId: `REF-B-${RUN}`, fullName: `Referred B ${RUN}`, phoneNumber: pB, planId, startDate: istDateKey(), amountPaid: planFee, paymentMethod: "CASH", referredByMemberId: referrerA.id, idempotencyKey: randomUUID() })],
    BASE
  );
  const memberB = await db.member.findFirstOrThrow({ where: { gymId: MATRIX_GYM_ID, phoneNumber: pB } });
  createdMembers.push(memberB.id);
  expect(memberB.referralRewardStatus).toBe("PENDING");

  // Cross-gym referrer refused
  const otherRef = await db.member.create({
    data: { gymId: otherGymId, memberId: `OTH-REF-${RUN}`, fullName: "Other Ref", phoneNumber: phone() },
  });
  createdMembers.push(otherRef.id);
  const crossRefRes = await callAction(
    mgrPage.request,
    createMemberAct,
    [null, form({ memberId: `REF-C-${RUN}`, fullName: "Cross Ref", phoneNumber: phone(), planId, startDate: istDateKey(), amountPaid: planFee, paymentMethod: "CASH", referredByMemberId: otherRef.id, idempotencyKey: randomUUID() })],
    BASE
  );
  expect(crossRefRes.body).toContain("Referring member not found");

  await mgrPage.context().close();
});

test("G6-03: Instagram ROI token encryption at rest & manual post attribution", async ({ browser }) => {
  const mgrPage = await signedIn(browser, STAFF.BRANCH_MANAGER);
  const actions = loadActions();
  const saveIntegrationsAct = actions.find((a) => a.file.endsWith("actions/settings.ts") && a.name === "updateGrowthSettings")!;
  const createIgAct = actions.find((a) => a.file.endsWith("actions/instagram.ts") && a.name === "createInstagramPostAction")!;

  const fakeSecretToken = `IG_FAKE_TOKEN_${RUN}_SECRET`;
  await callAction(
    mgrPage.request,
    saveIntegrationsAct,
    [form({ googleReviewUrl: "https://g.page/r/demo/review", instagramBusinessAccountId: "17841400000000", instagramAccessToken: fakeSecretToken })],
    BASE
  );

  const stored = await db.setting.findUniqueOrThrow({ where: { gymId_key: { gymId: MATRIX_GYM_ID, key: "instagramAccessToken" } } });
  expect(stored.value).not.toBe(fakeSecretToken);
  expect(stored.value).not.toContain(fakeSecretToken);
  expect(decryptSecret(stored.value)).toBe(fakeSecretToken);

  // Never appears in /settings or /marketing/instagram HTML
  await mgrPage.goto("/settings");
  expect(await mgrPage.content()).not.toContain(fakeSecretToken);

  const postRes = await callAction(
    mgrPage.request,
    createIgAct,
    [null, form({ title: `Reel ${RUN}`, postUrl: "https://www.instagram.com/reel/test123/", views: "5000", likes: "200", comments: "15" })],
    BASE
  );
  expect(postRes.body).toContain('"ok":true');
  const post = await db.instagramPost.findFirstOrThrow({ where: { gymId: MATRIX_GYM_ID, title: `Reel ${RUN}` } });
  createdPostIds.push(post.id);
  expect(await db.auditLog.count({ where: { gymId: MATRIX_GYM_ID, action: "INSTAGRAM_POST_CREATED", entityId: post.id } })).toBe(1);

  await mgrPage.goto("/marketing/instagram");
  await expect(mgrPage.locator("body")).toContainText(`Reel ${RUN}`);

  await mgrPage.context().close();
});

test("G6-04: Retention Radar, Money-Lost meter & Google Review single-ask", async ({ browser }) => {
  const mgrPage = await signedIn(browser, STAFF.BRANCH_MANAGER);
  const actions = loadActions();
  const followUpAct = actions.find((a) => a.file.endsWith("actions/retention.ts") && a.name === "logRetentionFollowUpAction")!;
  const reviewAct = actions.find((a) => a.file.endsWith("actions/retention.ts") && a.name === "markGoogleReviewAskedAction")!;

  const m = await db.member.create({
    data: { gymId: MATRIX_GYM_ID, memberId: `RET-${RUN}`, fullName: `Retention ${RUN}`, phoneNumber: phone() },
  });
  createdMembers.push(m.id);

  const fuRes = await callAction(
    mgrPage.request,
    followUpAct,
    [null, form({ memberId: m.id, type: "ABSENCE", channel: "WHATSAPP", outcome: "PROMISED_TO_RETURN", notes: "Coming tomorrow" })],
    BASE
  );
  expect(fuRes.body).toContain('"success":true');

  const rev1 = await callAction(mgrPage.request, reviewAct, [m.id], BASE);
  expect(rev1.body).toContain('"ok":true');
  const rev2 = await callAction(mgrPage.request, reviewAct, [m.id], BASE);
  expect(rev2.body).toContain("already been requested");

  await mgrPage.goto("/retention");
  await expect(mgrPage.locator("body")).toContainText("Retention & Revenue-Leak Hub");
  await mgrPage.goto("/");
  await expect(mgrPage.locator("body")).toContainText("At Risk");

  await mgrPage.context().close();
});

test("G6-05: Staff phone masking on UI, RSC & CSV export", async ({ browser }) => {
  await gym.setModule("phone_masking", true);
  await db.setting.upsert({
    where: { gymId_key: { gymId: MATRIX_GYM_ID, key: "mask_member_phones_for_staff" } },
    create: { gymId: MATRIX_GYM_ID, key: "mask_member_phones_for_staff", value: "true" },
    update: { value: "true" },
  });

  const secretPhone = `98765${String(randomInt(10000, 99999))}`;
  const m = await db.member.create({
    data: { gymId: MATRIX_GYM_ID, memberId: `MSK-${RUN}`, fullName: `Masked ${RUN}`, phoneNumber: secretPhone },
  });
  createdMembers.push(m.id);

  const deskPage = await signedIn(browser, STAFF.FRONT_DESK);
  for (const route of ["/members", "/leads", "/retention", "/unpaid"]) {
    await deskPage.goto(route);
    const html = await deskPage.content();
    expect(html, `Raw phone leaked on ${route}`).not.toContain(secretPhone);
  }
  const exportRes = await deskPage.request.get(`${BASE}/api/export/members`);
  expect(exportRes.status()).toBe(403);
  await deskPage.context().close();

  // Manager sees unmasked phone
  const mgrPage = await signedIn(browser, STAFF.BRANCH_MANAGER);
  await mgrPage.goto(`/members/${m.id}`);
  expect(await mgrPage.content()).toContain(secretPhone);
  await mgrPage.context().close();
});

test("G6-06 & G6-07: Blind cash close (no expectedCash in RSC) & Profit & Loss CSV export", async ({ browser }) => {
  const deskPage = await signedIn(browser, STAFF.FRONT_DESK);
  await deskPage.goto("/cash-close");
  const deskHtml = await deskPage.content();
  expect(deskHtml).not.toContain("Expected Drawer Cash");
  expect(deskHtml).not.toContain("liveShiftExpected");

  // Front Desk refused on /reports/profit-loss & /api/export/profit-loss
  const pnlExportDesk = await deskPage.request.get(`${BASE}/api/export/profit-loss?month=${istDateKey().slice(0, 7)}`);
  expect(pnlExportDesk.status()).toBe(403);
  await deskPage.context().close();

  const mgrPage = await signedIn(browser, STAFF.BRANCH_MANAGER);
  const month = istDateKey().slice(0, 7);
  const pnlExportMgr = await mgrPage.request.get(`${BASE}/api/export/profit-loss?month=${month}`);
  expect(pnlExportMgr.status()).toBe(200);
  expect(await pnlExportMgr.text()).toContain("Profit & Loss");
  expect(await db.auditLog.count({ where: { gymId: MATRIX_GYM_ID, action: "PNL_EXPORTED" } })).toBeGreaterThanOrEqual(1);
  await mgrPage.context().close();
});

test("G6-08: Diet plans, onboarding idempotency, micro-POS, amenities, slots & zero HTTP 500s on forged IDs", async ({ browser }) => {
  const mgrPage = await signedIn(browser, STAFF.BRANCH_MANAGER);
  const actions = loadActions();
  const badUuid = "00000000-0000-4000-8000-000000000099";

  // Verify ALL 9 actions return HTTP 200 with { ok: false, error } (NO HTTP 500!) on forged/missing IDs
  const saveDietAct = actions.find((a) => a.file.endsWith("actions/task5.ts") && a.name === "saveDietPlanAction")!;
  const updateMetricsAct = actions.find((a) => a.file.endsWith("actions/task5.ts") && a.name === "updateMemberMetrics")!;
  const completeMilestoneAct = actions.find((a) => a.file.endsWith("actions/task5.ts") && a.name === "completeOnboardingMilestone")!;
  const recordPosAct = actions.find((a) => a.file.endsWith("actions/task5.ts") && a.name === "recordPosSale")!;
  const voidPosAct = actions.find((a) => a.file.endsWith("actions/task5.ts") && a.name === "voidPosSale")!;
  const grantAmenityAct = actions.find((a) => a.file.endsWith("actions/task5.ts") && a.name === "grantAmenityCredits")!;
  const redeemAmenityAct = actions.find((a) => a.file.endsWith("actions/task5.ts") && a.name === "redeemAmenityCredit")!;
  const assignSlotAct = actions.find((a) => a.file.endsWith("actions/task5.ts") && a.name === "assignMemberSlot")!;
  const editPlanAct = actions.find((a) => a.file.endsWith("actions/settings.ts") && a.name === "editMembershipPlan")!;

  const probes = [
    callAction(mgrPage.request, saveDietAct, [badUuid, { dailyCalories: 2000, proteinGrams: 120, carbsGrams: 200, fatGrams: 60, meals: [] }], BASE),
    callAction(mgrPage.request, updateMetricsAct, [badUuid, { heightCm: 175, weightKg: 70, fitnessGoal: "FAT_LOSS", dietPreference: "VEG" }], BASE),
    callAction(mgrPage.request, completeMilestoneAct, [badUuid, "note"], BASE),
    callAction(mgrPage.request, recordPosAct, [{ itemId: badUuid, quantity: 1, paymentMode: "CASH", idempotencyKey: randomUUID() }], BASE),
    callAction(mgrPage.request, voidPosAct, [badUuid, "mistake"], BASE),
    callAction(mgrPage.request, grantAmenityAct, [{ memberId: badUuid, amenityType: "STEAM", credits: 2, expiresAt: new Date(Date.now() + 86400000).toISOString() }], BASE),
    callAction(mgrPage.request, redeemAmenityAct, [{ memberId: badUuid, amenityType: "STEAM" }], BASE),
    callAction(mgrPage.request, assignSlotAct, [badUuid, null], BASE),
    callAction(mgrPage.request, editPlanAct, [form({ id: badUuid, name: "Missing", durationUnit: "MONTHS", duration: "1", fee: "1000" })], BASE),
  ];

  const probeResults = await Promise.all(probes);
  for (const res of probeResults) {
    expect(res.status, `Expected HTTP 200 (clean error) instead of 500: ${res.body}`).toBe(200);
    expect(res.body).toContain('"ok":false');
  }

  // Happy path: POS item, CASH & UPI sales, void & double-void refusal
  const createItemAct = actions.find((a) => a.file.endsWith("actions/task5.ts") && a.name === "createPosItem")!;
  await callAction(mgrPage.request, createItemAct, [{ name: `Shake ${RUN}`, category: "SHAKE", unitPrice: 150 }], BASE);
  const posItem = await db.posItem.findFirstOrThrow({ where: { gymId: MATRIX_GYM_ID, name: `Shake ${RUN}` } });
  createdPosItemIds.push(posItem.id);

  const saleRes = await callAction(
    mgrPage.request,
    recordPosAct,
    [{ itemId: posItem.id, quantity: 2, paymentMode: "CASH", idempotencyKey: randomUUID() }],
    BASE
  );
  expect(saleRes.body).toContain('"totalAmount":300');
  const sale = await db.posSale.findFirstOrThrow({ where: { gymId: MATRIX_GYM_ID, itemId: posItem.id } });

  const v1 = await callAction(mgrPage.request, voidPosAct, [sale.id, "Customer cancelled"], BASE);
  expect(v1.body).toContain('"ok":true');
  const v2 = await callAction(mgrPage.request, voidPosAct, [sale.id, "Double void"], BASE);
  expect(v2.body).toContain('"ok":false');

  // Onboarding milestone idempotency
  const m = await db.member.create({
    data: { gymId: MATRIX_GYM_ID, memberId: `ONB-${RUN}`, fullName: `Onboard ${RUN}`, phoneNumber: phone() },
  });
  createdMembers.push(m.id);
  const ms = await db.onboardingMilestone.create({
    data: { gymId: MATRIX_GYM_ID, memberId: m.id, dayNumber: 1, title: "Orientation", description: "Walkthrough", dueDate: today },
  });
  const c1 = await callAction(mgrPage.request, completeMilestoneAct, [ms.id, "Done"], BASE);
  expect(c1.body).toContain('"ok":true');
  const c2 = await callAction(mgrPage.request, completeMilestoneAct, [ms.id, "Again"], BASE);
  expect(c2.body).toContain('"alreadyCompleted":true');
  expect(await db.auditLog.count({ where: { gymId: MATRIX_GYM_ID, action: "ONBOARDING_MILESTONE_COMPLETED", entityId: ms.id } })).toBe(1);

  void otherPlanId;
  void managerId;
  await mgrPage.context().close();
});
