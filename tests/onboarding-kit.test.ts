import { describe, it } from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { prisma } from "../src/backend/prisma";
import { capabilityDeniedResponse } from "../src/backend/auth-guard";
import { MEMBER_IMPORT_HEADERS, importMembersInTransaction, normalizeIndianPhone, previewMemberImport, sanitizeSpreadsheetCell } from "../src/backend/member-import";
import { featureDefaultsForTier, provisionTenant, provisionTenantInTransaction, type TenantInput } from "../src/backend/tenant-provisioning";
import { getMemberExportBatch, memberCsvCell, memberExportLine, recordMemberExportAudit } from "../src/backend/member-export";
import { istDateKey } from "../src/shared/ist-date";

const suffix = () => `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
const csvQuote = (v: string) => `"${v.replace(/"/g, '""')}"`;
const csvRow = (values: string[]) => values.map(csvQuote).join(",");
const rollback = "onboarding-kit-test-rollback";

describe("Final Day-1 Onboarding & Launch Polish", () => {
  it("normalizes Indian phones and neutralizes formula-leading cells", () => {
    assert.equal(normalizeIndianPhone("9876543210"), "9876543210");
    assert.equal(normalizeIndianPhone("+91 98765-43210"), "9876543210");
    assert.equal(normalizeIndianPhone("09876543210"), "9876543210");
    assert.equal(normalizeIndianPhone("123"), null);
    for (const prefix of ["=", "+", "-", "@", "\t", "\r"]) assert.ok(sanitizeSpreadsheetCell(`${prefix}CMD|payload`).startsWith("'"));
  });

  it("previews CSV and XLSX, normalizes phones/dates, and blocks a phone repeated within one file", async () => {
    // Pick a gym that actually has an active plan; "any active gym" depended on row order and was flaky.
    const gym = await prisma.gym.findFirst({ where: { isActive: true, membershipPlans: { some: { isActive: true } } }, orderBy: { createdAt: "asc" } }); assert.ok(gym);
    const plan = await prisma.membershipPlan.findFirst({ where: { gymId: gym.id, isActive: true } }); assert.ok(plan);
    const phone = `8${Math.floor(100000000 + Math.random() * 899999999)}`;
    const makeCsv = (number: string) => [csvRow([...MEMBER_IMPORT_HEADERS]), csvRow(["Onboarding Test", number, "Female", plan.name, "2026-11-01", "2026-12-01", "100", "50", ""])].join("\r\n");
    const repeated = makeCsv(phone) + "\r\n" + csvRow(["Duplicate Test", `+91${phone}`, "Male", plan.name, "2026-11-01", "2026-12-01", "100", "50", ""]);
    // The same phone twice in one file (also as +91…) is ambiguous: both rows are errors and the import is blocked.
    const repeatedPreview = await previewMemberImport(gym.id, Buffer.from(repeated), "members.csv");
    assert.equal(repeatedPreview.validCount, 0); assert.equal(repeatedPreview.errorCount, 2);
    assert.ok(repeatedPreview.rows.every((row) => /more than once in this file/.test(row.message)));
    const result = await previewMemberImport(gym.id, Buffer.from(makeCsv(`+91 ${phone}`)), "members.csv");
    assert.equal(result.validCount, 1); assert.equal(result.errorCount, 0);
    assert.equal(result.valid[0].phoneNumber, phone); assert.equal(istDateKey(result.valid[0].startDate), "2026-11-01");

    const workbook = new ExcelJS.Workbook(); const sheet = workbook.addWorksheet("Members");
    sheet.addRow([...MEMBER_IMPORT_HEADERS]); sheet.addRow(["Workbook Member", phone.slice(0, 0) + `7${phone.slice(1)}`, "Other", plan.name, new Date("2026-10-10T00:00:00Z"), new Date("2026-11-10T00:00:00Z"), 0, 250, ""]);
    const xlsx = Buffer.from(await workbook.xlsx.writeBuffer());
    const workbookPreview = await previewMemberImport(gym.id, xlsx, "members.xlsx");
    assert.equal(workbookPreview.validCount, 1); assert.equal(istDateKey(workbookPreview.valid[0].startDate), "2026-10-10");
  });

  it("rejects files over 2 MB and CSV files over 2,000 data rows", async () => {
    const gym = await prisma.gym.findFirst({ where: { slug: { not: null }, isDemo: false }, orderBy: { createdAt: "asc" } }); assert.ok(gym);
    await assert.rejects(() => previewMemberImport(gym.id, Buffer.alloc(2 * 1024 * 1024 + 1), "too-large.csv"), /2 MB/);
    const body = [csvRow([...MEMBER_IMPORT_HEADERS]), ...Array.from({ length: 2_001 }, () => csvRow(["Row Member", "9876543210", "", "", "", "", "", "", ""]))].join("\n");
    await assert.rejects(() => previewMemberImport(gym.id, Buffer.from(body), "too-many.csv"), /2,000/);
  });

  it("creates member, IST membership, opening payment and one audit row transactionally, then rolls back the fixture", async () => {
    const gym = await prisma.gym.findFirst({ where: { isActive: true } }); assert.ok(gym);
    const actor = await prisma.user.findFirst({ where: { gymId: gym.id } }); assert.ok(actor);
    const unique = suffix(); const phone = `7${Math.floor(100000000 + Math.random() * 899999999)}`;
    await assert.rejects(prisma.$transaction(async (tx) => {
      const plan = await tx.membershipPlan.create({ data: { gymId: gym.id, name: `Import Plan ${unique}`, fee: 0, durationMonths: 1 } });
      const csv = [csvRow([...MEMBER_IMPORT_HEADERS]), csvRow(["Bulk Member", phone, "Female", plan.name, "2026-11-01", "2026-12-01", "100", "50", "BIO-TEST"])].join("\r\n");
      const preview = await previewMemberImport(gym.id, Buffer.from(csv), "members.csv", tx);
      const imported = await importMembersInTransaction(tx, gym.id, { userId: actor.id, role: actor.role }, [...preview.valid, ...preview.valid]);
      assert.deepEqual(imported, { members: 1, memberships: 1, payments: 1, duplicates: 1 });
      const member = await tx.member.findFirst({ where: { gymId: gym.id, phoneNumber: phone }, include: { memberships: true, payments: { include: { allocations: true } } } });
      assert.ok(member); assert.equal(member.memberships.length, 1); assert.equal(istDateKey(member.memberships[0].startDate), "2026-11-01");
      assert.equal(member.payments[0].mode, "NETBANKING"); assert.equal(member.payments[0].allocations.length, 1);
      assert.equal(await tx.auditLog.count({ where: { gymId: gym.id, action: "MEMBERS_BULK_IMPORTED", details: { contains: '"members":1' } } }), 1);
      throw new Error(rollback);
    }), new RegExp(rollback));
    assert.equal(await prisma.member.count({ where: { gymId: gym.id, phoneNumber: phone } }), 0);
  });

  it("returns 403 for Front Desk and Trainer on finance-only routes", () => {
    assert.equal(capabilityDeniedResponse("FRONT_DESK", "finance.view")?.status, 403);
    assert.equal(capabilityDeniedResponse("TRAINER", "finance.view")?.status, 403);
    assert.equal(capabilityDeniedResponse("BRANCH_MANAGER", "finance.view"), null);
    assert.equal(capabilityDeniedResponse("CHAIN_OWNER", "finance.view"), null);
  });

  it("dry-run provisions nothing; real provisioning is idempotent, tiered, and tenant-isolated", async () => {
    const unique = suffix();
    const input: TenantInput = { name: `Onboard ${unique}`, slug: `onboard-${unique}`.slice(0, 62), ownerEmail: `owner-${unique}@example.test`, ownerName: "Test Owner", tier: "starter", password: "test-only-initial-password" };
    // Scoped to this tenant's slug/email: other test files create gyms in parallel, so global counts are not stable.
    const dryRun = await provisionTenant(input, { dryRun: true });
    assert.equal(dryRun.dryRun, true);
    assert.equal(await prisma.gym.findUnique({ where: { slug: input.slug } }), null);
    assert.equal(await prisma.user.findUnique({ where: { email: input.ownerEmail } }), null);
    assert.equal(await prisma.platformAuditLog.count({ where: { action: "GYM_PROVISIONED", afterJson: { path: ["slug"], equals: input.slug } } }), 0);
    assert.equal(featureDefaultsForTier("starter").cash_drawer_close, false); assert.equal(featureDefaultsForTier("starter").leads_board, true); assert.equal(featureDefaultsForTier("starter").micro_pos, false);
    await assert.rejects(prisma.$transaction(async (tx) => {
      const result = await provisionTenantInTransaction(tx, input, "bcrypt-hash-test");
      assert.equal(result.created, true);
      const gym = await tx.gym.findUniqueOrThrow({ where: { id: result.gymId }, include: { users: true, membershipPlans: true, settings: true } });
      assert.equal(gym.users[0].role, "BRANCH_MANAGER"); assert.equal(gym.users[0].mustChangePassword, true); assert.equal(gym.membershipPlans.length, 5);
      assert.equal(gym.planTier, "STARTER"); assert.equal(gym.maxActiveMembers, 50); assert.equal(gym.maxStaffUsers, 3); assert.equal(gym.subscriptionStatus, "TRIAL");
      assert.equal(gym.settings.find((setting) => setting.key === "micro_pos")?.value, "false");
      assert.equal(await tx.auditLog.count({ where: { gymId: gym.id, action: "GYM_PROVISIONED" } }), 1);
      const replay = await provisionTenantInTransaction(tx, input, "another-hash"); assert.equal(replay.created, false); assert.equal(replay.gymId, result.gymId);
      throw new Error(rollback);
    }), new RegExp(rollback));
    assert.equal(await prisma.gym.findUnique({ where: { slug: input.slug } }), null);
  });

  it("streams formula-safe CSV cells, scopes export rows by gym, and records the export audit", async () => {
    assert.match(memberCsvCell("=CMD|payload"), /^"'=CMD/);
    assert.match(memberCsvCell("\t=1+1"), /^"'\t=1/);
    const actor = await prisma.user.findFirst(); assert.ok(actor);
    const gym = await prisma.gym.findUnique({ where: { id: actor.gymId } }); assert.ok(gym);
    const unique = suffix(); const phone = `6${Math.floor(100000000 + Math.random() * 899999999)}`;
    await assert.rejects(prisma.$transaction(async (tx) => {
      const otherGym = await tx.gym.create({ data: { name: `Isolation ${unique}`, slug: `isolation-${unique}`.slice(0, 62) } });
      await tx.member.create({ data: { gymId: otherGym.id, memberId: `OTHER-${unique}`, fullName: "Other Tenant Marker", phoneNumber: phone } });
      const ownMember = await tx.member.create({ data: { gymId: gym.id, memberId: `OWN-${unique}`, fullName: "Own Tenant Marker", phoneNumber: `5${phone.slice(1)}` } });
      const membership = await tx.membership.create({ data: { gymId: gym.id, memberId: ownMember.id, startDate: new Date(Date.now() - 5 * 86_400_000), endDate: new Date(Date.now() + 30 * 86_400_000), fee: 1_000 } });
      const payment = await tx.payment.create({ data: { gymId: gym.id, memberId: ownMember.id, amount: 200, date: new Date(), method: "CASH", mode: "CASH", recordedById: actor.id } });
      await tx.paymentAllocation.create({ data: { paymentId: payment.id, membershipId: membership.id, amount: 200 } });
      const own = await getMemberExportBatch(gym.id, undefined, new Date(), tx);
      assert.ok(own.some((m) => m.memberId === `OWN-${unique}`)); assert.ok(!own.some((m) => m.memberId === `OTHER-${unique}`));
      const line = memberExportLine({ ...own.find((m) => m.memberId === `OWN-${unique}`)!, fullName: "=CMD|payload" });
      assert.match(line, /"'=CMD\|payload"/); assert.match(line, /"800\.00"/);
      const exportsBefore = await tx.auditLog.count({ where: { gymId: gym.id, action: "MEMBERS_EXPORTED" } });
      await recordMemberExportAudit(tx, gym.id, { userId: actor.id, role: "BRANCH_MANAGER" });
      assert.equal(await tx.auditLog.count({ where: { gymId: gym.id, action: "MEMBERS_EXPORTED" } }), exportsBefore + 1);
      throw new Error(rollback);
    }), new RegExp(rollback));
  });
});
