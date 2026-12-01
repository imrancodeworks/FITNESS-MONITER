import { Readable } from "node:stream";
import { randomUUID } from "node:crypto";
import ExcelJS from "exceljs";
import type { Prisma, PrismaClient, MemberGender } from "@prisma/client";
import { istMidnight, istDateKey, parseIstDay } from "@/lib/ist-date";
import { writeAudit } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { assertActiveMemberQuota } from "@/lib/entitlements";

export const MEMBER_IMPORT_MAX_BYTES = 2 * 1024 * 1024;
export const MEMBER_IMPORT_MAX_ROWS = 2_000;
export const MEMBER_IMPORT_HEADERS = ["Full Name", "Phone", "Gender", "Plan Name", "Start Date (YYYY-MM-DD)", "Expiry Date (YYYY-MM-DD)", "Amount Paid", "Pending Balance", "Biometric ID"] as const;
const BATCH_SIZE = 200;
type Db = PrismaClient | Prisma.TransactionClient;

export type ImportRow = {
  row: number;
  fullName: string;
  phoneNumber: string;
  gender: MemberGender;
  planId: string;
  planName: string;
  startDate: Date;
  expiryDate: Date;
  amountPaid: number;
  pendingBalance: number;
  biometricId: string | null;
};
export type ImportPreviewRow = { row: number; phone: string; name: string; status: "valid" | "duplicate" | "error"; message: string };
export type ImportPreview = { rows: ImportPreviewRow[]; valid: ImportRow[]; validCount: number; duplicateCount: number; errorCount: number };

function text(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") {
    if ("text" in value && typeof (value as { text?: unknown }).text === "string") return (value as { text: string }).text;
    if ("result" in value) return text((value as { result?: unknown }).result);
    if ("richText" in value && Array.isArray((value as { richText?: unknown }).richText)) return (value as { richText: { text: string }[] }).richText.map((part) => part.text).join("");
    return "";
  }
  return String(value).trim();
}

/** Neutralizes spreadsheet formulas before user text is stored or exported. */
export function sanitizeSpreadsheetCell(value: string): string {
  return /^[\s]*[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

export function normalizeIndianPhone(value: string): string | null {
  const raw = value.trim().replace(/[\s().-]/g, "");
  const digits = raw.replace(/^\+/, "");
  const normalized = digits.startsWith("91") && digits.length === 12 ? digits.slice(2)
    : digits.startsWith("0") && digits.length === 11 ? digits.slice(1) : digits;
  return /^\d{10}$/.test(normalized) ? normalized : null;
}

async function workbookRows(buffer: Buffer, filename: string): Promise<unknown[][]> {
  const workbook = new ExcelJS.Workbook();
  const ext = filename.toLowerCase().split(".").pop();
  if (ext === "xlsx") await workbook.xlsx.load(buffer as any);
  else if (ext === "csv") await workbook.csv.read(Readable.from([buffer]));
  else throw new Error("Upload a .csv or .xlsx file.");
  const sheet = workbook.worksheets[0];
  if (!sheet) throw new Error("The file has no worksheet.");
  if (sheet.rowCount > MEMBER_IMPORT_MAX_ROWS + 1) throw new Error("The file may contain at most 2,000 member rows.");
  const rows: unknown[][] = [];
  sheet.eachRow({ includeEmpty: false }, (row) => {
    const values = row.values as unknown[];
    rows.push(Array.isArray(values) ? values.slice(1) : []);
  });
  return rows;
}

export async function previewMemberImport(gymId: string, buffer: Buffer, filename: string, db: Db = prisma): Promise<ImportPreview> {
  if (buffer.byteLength > MEMBER_IMPORT_MAX_BYTES) throw new Error("File exceeds the 2 MB upload limit.");
  const rows = await workbookRows(buffer, filename);
  const header = (rows.shift() ?? []).map((v) => text(v).toLowerCase());
  const indexes = MEMBER_IMPORT_HEADERS.map((h) => header.indexOf(h.toLowerCase()));
  if (indexes.some((i) => i < 0)) throw new Error(`Required columns: ${MEMBER_IMPORT_HEADERS.join(", ")}.`);
  if (rows.length > MEMBER_IMPORT_MAX_ROWS) throw new Error("The file may contain at most 2,000 member rows.");

  const plans = await db.membershipPlan.findMany({ where: { gymId, isActive: true }, select: { id: true, name: true } });
  const planByName = new Map(plans.map((p) => [p.name.trim().toLowerCase(), p]));
  const parsed = rows.map((cells, i) => {
    const cell = (index: number) => {
      if (index < 0) return "";
      const value = cells[index];
      return value instanceof Date ? istDateKey(value) : text(value);
    };
    const phoneRaw = cell(indexes[1]);
    const phone = normalizeIndianPhone(phoneRaw);
    const name = sanitizeSpreadsheetCell(cell(indexes[0])).trim();
    const planName = sanitizeSpreadsheetCell(cell(indexes[3])).trim();
    const genderText = sanitizeSpreadsheetCell(cell(indexes[2])).trim().toUpperCase();
    const gender: MemberGender | undefined = genderText ? ({ MALE: "MALE", FEMALE: "FEMALE", OTHER: "OTHER" } as Record<string, MemberGender>)[genderText] : "UNSPECIFIED";
    const plan = planByName.get(planName.toLowerCase());
    const startRaw = cell(indexes[4]);
    const expiryRaw = cell(indexes[5]);
    const startDate = parseIstDay(startRaw);
    const expiryDate = parseIstDay(expiryRaw);
    const paid = Number(cell(indexes[6]) || 0);
    const pending = Number(cell(indexes[7]) || 0);
    const biometricId = sanitizeSpreadsheetCell(cell(indexes[8])).trim() || null;
    const errors = [
      name.length < 2 || name.length > 100 ? "Full Name must be 2–100 characters." : "",
      !phone ? "Phone must be a valid 10-digit Indian number." : "",
      genderText && !gender ? "Gender must be Male, Female, Other, or blank." : "",
      !plan ? `Plan '${planName || "(blank)"}' is not active in this gym.` : "",
      !startDate ? "Start Date must be a valid YYYY-MM-DD date." : "",
      !expiryDate ? "Expiry Date must be a valid YYYY-MM-DD date." : "",
      startDate && expiryDate && expiryDate < startDate ? "Expiry Date cannot precede Start Date." : "",
      !Number.isFinite(paid) || paid < 0 ? "Amount Paid must be zero or greater." : "",
      !Number.isFinite(pending) || pending < 0 ? "Pending Balance must be zero or greater." : "",
      biometricId && biometricId.length > 64 ? "Biometric ID must be 64 characters or fewer." : "",
    ].filter(Boolean);
    return { row: i + 2, name, phone, phoneRaw, gender, plan, planName, startDate, expiryDate, paid, pending, biometricId, errors };
  }).filter((r) => r.name || r.phone || r.planName);

  const phones = [...new Set(parsed.flatMap((r) => r.phone ? [r.phone] : []))];
  const existing = new Set((await db.member.findMany({ where: { gymId, phoneNumber: { in: phones } }, select: { phoneNumber: true } })).map((m) => m.phoneNumber));
  const seen = new Set<string>();
  const valid: ImportRow[] = [];
  const output: ImportPreviewRow[] = [];
  for (const r of parsed) {
    const duplicate = Boolean(r.phone && (existing.has(r.phone) || seen.has(r.phone)));
    if (r.phone) seen.add(r.phone);
    const status = r.errors.length ? "error" : duplicate ? "duplicate" : "valid";
    const message = r.errors.join(" ") || (duplicate ? "Phone already exists in this gym or earlier in this file; this row will be skipped." : "Ready to import.");
    output.push({ row: r.row, phone: r.phone ?? sanitizeSpreadsheetCell(r.phoneRaw), name: r.name, status, message });
    if (status === "valid" && r.phone && r.plan && r.startDate && r.expiryDate) valid.push({
      row: r.row, fullName: r.name, phoneNumber: r.phone, gender: r.gender ?? "UNSPECIFIED", planId: r.plan.id, planName: r.plan.name,
      startDate: r.startDate, expiryDate: r.expiryDate, amountPaid: r.paid, pendingBalance: r.pending, biometricId: r.biometricId,
    });
  }
  return { rows: output, valid, validCount: valid.length, duplicateCount: output.filter((r) => r.status === "duplicate").length, errorCount: output.filter((r) => r.status === "error").length };
}

export async function importMembersInTransaction(tx: Prisma.TransactionClient, gymId: string, actor: { userId: string; role: string }, rows: ImportRow[]) {
  if (rows.length) await assertActiveMemberQuota(gymId, rows.length, tx);
  const imported = { members: 0, memberships: 0, payments: 0, duplicates: 0 };
  for (let offset = 0; offset < rows.length; offset += BATCH_SIZE) {
    const batch = rows.slice(offset, offset + BATCH_SIZE);
    const inserted = await tx.member.createManyAndReturn({
      data: batch.map((r) => ({ gymId, memberId: `IMP-${randomUUID().slice(0, 12).toUpperCase()}`, fullName: r.fullName, phoneNumber: r.phoneNumber, gender: r.gender, biometricId: r.biometricId })),
      skipDuplicates: true, select: { id: true, phoneNumber: true },
    });
    imported.duplicates += batch.length - inserted.length;
    imported.members += inserted.length;
    const byPhone = new Map(batch.map((row) => [row.phoneNumber, row]));
    const membershipRows = inserted.map((member) => {
      const source = byPhone.get(member.phoneNumber)!;
      return { gymId, memberId: member.id, planId: source.planId, startDate: source.startDate, endDate: source.expiryDate, fee: Math.round((source.amountPaid + source.pendingBalance) * 100) / 100 };
    });
    if (!membershipRows.length) continue;
    const memberships = await tx.membership.createManyAndReturn({ data: membershipRows, select: { id: true, memberId: true } });
    imported.memberships += memberships.length;
    const membershipByMember = new Map(memberships.map((m) => [m.memberId, m.id]));
    const payRows = inserted.flatMap((member) => {
      const source = byPhone.get(member.phoneNumber)!;
      if (source.amountPaid <= 0) return [];
      return [{ gymId, memberId: member.id, amount: source.amountPaid, date: istMidnight(istDateKey(source.startDate)), method: "IMPORT", mode: "NETBANKING" as const,
        notes: "Opening payment imported; collection date was not provided. Excluded from cash drawer totals.", recordedById: actor.userId,
        idempotencyKey: `bulk-import:${randomUUID()}` }];
    });
    if (payRows.length) {
      const payments = await tx.payment.createManyAndReturn({ data: payRows, select: { id: true, memberId: true, amount: true } });
      imported.payments += payments.length;
      const allocations = payments.flatMap((payment) => {
        const membershipId = membershipByMember.get(payment.memberId);
        return membershipId ? [{ paymentId: payment.id, membershipId, amount: payment.amount }] : [];
      });
      if (allocations.length) await tx.paymentAllocation.createMany({ data: allocations });
    }
  }
  await writeAudit(tx, { gymId, action: "MEMBERS_BULK_IMPORTED", actor, entity: "Member", details: { ...imported, submittedRows: rows.length } });
  return imported;
}

export async function importMembers(gymId: string, actor: { userId: string; role: string }, rows: ImportRow[]) {
  return prisma.$transaction((tx) => importMembersInTransaction(tx, gymId, actor, rows), { maxWait: 10_000, timeout: 120_000 });
}

export function memberImportTemplateCsv(): string {
  return `${MEMBER_IMPORT_HEADERS.map((v) => `"${v}"`).join(",")}\r\n"Example Member","9876543210","Female","Monthly","2026-12-01","2027-01-01","1500","0",""\r\n`;
}
