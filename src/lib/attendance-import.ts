import ExcelJS from "exceljs";
import { Readable } from "node:stream";
import { prisma } from "@/lib/prisma";
import { istDateKey } from "@/lib/time";
import { writeAudit } from "@/lib/audit";
import type { RoleValue } from "@/lib/permissions";

export const MAX_IMPORT_BYTES = 2 * 1024 * 1024; // 2 MB
export const MAX_IMPORT_ROWS = 5000;

export type ImportPreset = "essl" | "zkteco" | "generic" | "auto";

export interface ImportRowError {
  row: number;
  identifier?: string;
  error: string;
}

export interface AttendanceImportResult {
  totalRows: number;
  importedCount: number;
  updatedCheckoutCount: number;
  skippedDuplicateCount: number;
  unmatchedCount: number;
  errors: ImportRowError[];
}

/** Sanitize cell values against CSV/formula injection (CWE-1236) */
export function sanitizeCellValue(val: unknown): string {
  if (val == null) return "";
  let str = "";
  if (typeof val === "object" && val !== null && "result" in val) {
    str = String((val as { result?: unknown }).result ?? "");
  } else if (val instanceof Date) {
    return val.toISOString();
  } else {
    str = String(val);
  }
  if (/^[=+\-@\t\r]/.test(str)) {
    str = str.replace(/^[=+\-@\t\r]+/, "");
  }
  return str.trim();
}

/** Robust date parsing for various machine timestamp representations */
export function parseMachineTimestamp(dateStr: string, timeStr?: string): Date | null {
  if (!dateStr) return null;

  // If dateStr is already an ISO or parsable standard string
  let combined = dateStr.trim();
  if (timeStr && timeStr.trim()) {
    combined = `${combined} ${timeStr.trim()}`;
  }

  // Handle DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = combined.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (dmyMatch) {
    const day = parseInt(dmyMatch[1]!, 10);
    const month = parseInt(dmyMatch[2]!, 10) - 1;
    const year = parseInt(dmyMatch[3]!, 10);
    const hour = dmyMatch[4] ? parseInt(dmyMatch[4], 10) : 0;
    const minute = dmyMatch[5] ? parseInt(dmyMatch[5], 10) : 0;
    const second = dmyMatch[6] ? parseInt(dmyMatch[6], 10) : 0;
    const d = new Date(year, month, day, hour, minute, second);
    if (!isNaN(d.getTime())) return d;
  }

  // Handle YYYY-MM-DD or YYYY/MM/DD
  const ymdMatch = combined.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (ymdMatch) {
    const year = parseInt(ymdMatch[1]!, 10);
    const month = parseInt(ymdMatch[2]!, 10) - 1;
    const day = parseInt(ymdMatch[3]!, 10);
    const hour = ymdMatch[4] ? parseInt(ymdMatch[4], 10) : 0;
    const minute = ymdMatch[5] ? parseInt(ymdMatch[5], 10) : 0;
    const second = ymdMatch[6] ? parseInt(ymdMatch[6], 10) : 0;
    const d = new Date(year, month, day, hour, minute, second);
    if (!isNaN(d.getTime())) return d;
  }

  const standard = new Date(combined);
  if (!isNaN(standard.getTime())) {
    return standard;
  }

  return null;
}

interface NormalizedPunch {
  rowNum: number;
  identifier: string;
  timestamp: Date;
  direction?: "IN" | "OUT" | "AUTO";
}

/**
 * Parses file buffer (.csv or .xlsx) using exceljs, extracts headers,
 * applies preset column mappings, and validates rows.
 */
export async function parseAttendanceFile(
  buffer: Buffer,
  filename: string,
  preset: ImportPreset = "auto"
): Promise<NormalizedPunch[]> {
  if (buffer.length > MAX_IMPORT_BYTES) {
    throw new Error(`File size (${(buffer.length / (1024 * 1024)).toFixed(1)} MB) exceeds 2 MB limit.`);
  }

  const isCsv = filename.toLowerCase().endsWith(".csv");
  const workbook = new ExcelJS.Workbook();

  if (isCsv) {
    const stream = Readable.from(buffer);
    await workbook.csv.read(stream);
  } else {
    await workbook.xlsx.load(buffer as any);
  }

  const worksheet = workbook.worksheets[0];
  if (!worksheet || worksheet.rowCount < 2) {
    throw new Error("Uploaded spreadsheet contains no data rows.");
  }

  if (worksheet.rowCount - 1 > MAX_IMPORT_ROWS) {
    throw new Error(`Spreadsheet row count (${worksheet.rowCount - 1}) exceeds maximum allowed (5,000 rows).`);
  }

  // Extract header row
  const headerRow = worksheet.getRow(1);
  const headers: string[] = [];
  headerRow.eachCell({ includeEmpty: true }, (cell, colNumber) => {
    headers[colNumber] = sanitizeCellValue(cell.value).toLowerCase().replace(/\s+/g, " ");
  });

  // Determine preset if auto
  let activePreset = preset;
  if (activePreset === "auto") {
    const joined = headers.join(" ");
    if (joined.includes("ac-no")) {
      activePreset = "zkteco";
    } else if (joined.includes("enroll") || joined.includes("badgenumber")) {
      activePreset = "essl";
    } else {
      activePreset = "generic";
    }
  }

  // Find column indices based on preset
  let idCol = -1;
  let timeCol = -1;
  let dateCol = -1;
  let statusCol = -1;

  for (let c = 1; c < headers.length; c++) {
    const h = headers[c] || "";
    if (idCol === -1 && /^(user\s*id|userid|enroll\s*id|enrollid|ac-no\.?|member\s*id|memberid|biometric\s*id|card\s*no|pin|badge)$/.test(h)) {
      idCol = c;
    }
    if (timeCol === -1 && /^(date\/time|datetime|date\s*time|punch\s*time|timestamp|time)$/.test(h)) {
      timeCol = c;
    }
    if (dateCol === -1 && /^date$/.test(h)) {
      dateCol = c;
    }
    if (statusCol === -1 && /^(status|state|punch\s*state|in\/out|direction|punch)$/.test(h)) {
      statusCol = c;
    }
  }

  // Fallback defaults if exact match wasn't found
  if (idCol === -1) {
    for (let c = 1; c < headers.length; c++) {
      const h = headers[c] || "";
      if (h.includes("user") || h.includes("id") || h.includes("card") || h.includes("pin")) {
        idCol = c;
        break;
      }
    }
  }

  if (timeCol === -1) {
    for (let c = 1; c < headers.length; c++) {
      const h = headers[c] || "";
      if (h.includes("time") || h.includes("date")) {
        timeCol = c;
        break;
      }
    }
  }

  if (idCol === -1 || timeCol === -1) {
    throw new Error(
      `Could not detect required Member Identifier or Date/Time column in header. Detected columns: [${headers.filter(Boolean).join(", ")}].`
    );
  }

  const punches: NormalizedPunch[] = [];

  for (let r = 2; r <= worksheet.rowCount; r++) {
    const row = worksheet.getRow(r);
    const idVal = sanitizeCellValue(row.getCell(idCol).value);
    if (!idVal) continue; // skip blank rows

    let rawTime = row.getCell(timeCol).value;
    let parsedDate: Date | null = null;

    if (rawTime instanceof Date) {
      parsedDate = rawTime;
    } else {
      const timeStr = sanitizeCellValue(rawTime);
      const dateStr = dateCol !== -1 && dateCol !== timeCol ? sanitizeCellValue(row.getCell(dateCol).value) : "";
      parsedDate = parseMachineTimestamp(dateStr || timeStr, dateStr ? timeStr : undefined);
    }

    if (!parsedDate || isNaN(parsedDate.getTime())) {
      continue;
    }

    let direction: "IN" | "OUT" | "AUTO" = "AUTO";
    if (statusCol !== -1) {
      const sVal = sanitizeCellValue(row.getCell(statusCol).value).toLowerCase();
      if (sVal === "out" || sVal === "check out" || sVal === "1" || sVal === "checkout") {
        direction = "OUT";
      } else if (sVal === "in" || sVal === "check in" || sVal === "0" || sVal === "checkin") {
        direction = "IN";
      }
    }

    punches.push({
      rowNum: r,
      identifier: idVal,
      timestamp: parsedDate,
      direction,
    });
  }

  return punches;
}

/**
 * Bulk imports attendance punches into the database with tenant isolation,
 * member matching, IN/OUT auto-pairing, duplicate skipping, and audit logging.
 */
export async function importAttendancePunches(
  gymId: string,
  userId: string,
  role: RoleValue,
  punches: NormalizedPunch[],
  filename: string
): Promise<AttendanceImportResult> {
  const result: AttendanceImportResult = {
    totalRows: punches.length,
    importedCount: 0,
    updatedCheckoutCount: 0,
    skippedDuplicateCount: 0,
    unmatchedCount: 0,
    errors: [],
  };

  if (punches.length === 0) {
    return result;
  }

  // 1. Preload members for fast O(1) matching within this gym
  const members = await prisma.member.findMany({
    where: { gymId, isArchived: false },
    select: {
      id: true,
      memberId: true,
      biometricId: true,
      phoneNumber: true,
      fullName: true,
    },
  });

  const byBio = new Map<string, typeof members[0]>();
  const byMemberId = new Map<string, typeof members[0]>();
  const byPhone = new Map<string, typeof members[0]>();

  for (const m of members) {
    if (m.biometricId) byBio.set(m.biometricId.toLowerCase(), m);
    if (m.memberId) byMemberId.set(m.memberId.toLowerCase(), m);
    const cleanPhone = m.phoneNumber.replace(/\D/g, "");
    if (cleanPhone) {
      byPhone.set(cleanPhone, m);
      if (cleanPhone.length > 10) byPhone.set(cleanPhone.slice(-10), m);
    }
  }

  // 2. Match punches to members
  const matchedPunches: { punch: NormalizedPunch; member: typeof members[0] }[] = [];

  for (const p of punches) {
    const raw = p.identifier.trim();
    const cleanRawPhone = raw.replace(/\D/g, "");
    const lower = raw.toLowerCase();

    const member = byBio.get(lower) ?? byMemberId.get(lower) ?? (cleanRawPhone ? byPhone.get(cleanRawPhone) : null);

    if (!member) {
      result.unmatchedCount++;
      result.errors.push({
        row: p.rowNum,
        identifier: p.identifier,
        error: `No active member matched identifier "${p.identifier}".`,
      });
      continue;
    }

    matchedPunches.push({ punch: p, member });
  }

  // 3. Sort punches chronologically
  matchedPunches.sort((a, b) => a.punch.timestamp.getTime() - b.punch.timestamp.getTime());

  // 4. Group punches by member & IST date for IN/OUT resolution
  const grouped = new Map<string, typeof matchedPunches>();
  for (const item of matchedPunches) {
    const dateKey = istDateKey(item.punch.timestamp);
    const groupKey = `${item.member.id}_${dateKey}`;
    const list = grouped.get(groupKey) ?? [];
    list.push(item);
    grouped.set(groupKey, list);
  }

  // 5. Commit punches transactionally
  await prisma.$transaction(async (tx) => {
    for (const [_, dayPunches] of grouped) {
      const member = dayPunches[0]!.member;

      // If explicit directions exist or need auto-pairing
      for (let i = 0; i < dayPunches.length; i++) {
        const item = dayPunches[i]!;
        const punch = item.punch;
        const at = punch.timestamp;
        const dateKey = istDateKey(at);

        // Auto-pairing: if AUTO, first punch is IN, second/last punch of day is OUT
        let dir = punch.direction;
        if (dir === "AUTO") {
          dir = i === 0 ? "IN" : i === dayPunches.length - 1 ? "OUT" : "IN";
        }

        const externalId = `IMPORT:${gymId}:${member.id}:${at.getTime()}:${dir}`;

        // Check if duplicate
        const existing = await tx.attendance.findUnique({
          where: { gymId_externalId: { gymId, externalId } },
          select: { id: true },
        });

        if (existing) {
          result.skippedDuplicateCount++;
          continue;
        }

        if (dir === "OUT") {
          // Check if an attendance row for this member on this date already has checkOut recorded (idempotency)
          const alreadyCheckedOut = await tx.attendance.findFirst({
            where: {
              gymId,
              memberId: member.id,
              date: dateKey,
              checkOut: { not: null },
            },
            select: { id: true, checkOut: true },
          });

          if (
            alreadyCheckedOut &&
            alreadyCheckedOut.checkOut &&
            Math.abs(alreadyCheckedOut.checkOut.getTime() - at.getTime()) < 60000
          ) {
            result.skippedDuplicateCount++;
            continue;
          }

          // Find open IN session for today
          const openSession = await tx.attendance.findFirst({
            where: {
              gymId,
              memberId: member.id,
              date: dateKey,
              punchDirection: "IN",
              checkOut: null,
            },
            orderBy: { checkIn: "desc" },
            select: { id: true },
          });

          if (openSession) {
            await tx.attendance.update({
              where: { id: openSession.id },
              data: { checkOut: at },
            });
            result.updatedCheckoutCount++;
            continue;
          }
        }

        // Record attendance entry
        await tx.attendance.create({
          data: {
            gymId,
            memberId: member.id,
            checkIn: at,
            checkOut: dir === "OUT" ? at : null,
            date: dateKey,
            punchDirection: dir,
            checkInType: "BIOMETRIC",
            verifiedStatus: "ALLOWED",
            externalId,
          },
        });
        result.importedCount++;
      }
    }

    // 6. Audit log entry
    await writeAudit(tx, {
      gymId,
      action: "ATTENDANCE_BULK_IMPORTED",
      actor: { userId, role },
      entity: "Attendance",
      after: {
        filename,
        totalRows: result.totalRows,
        importedCount: result.importedCount,
        updatedCheckoutCount: result.updatedCheckoutCount,
        skippedDuplicateCount: result.skippedDuplicateCount,
        unmatchedCount: result.unmatchedCount,
      },
    });
  });

  return result;
}
