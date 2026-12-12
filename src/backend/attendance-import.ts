import ExcelJS from "exceljs";
import { Readable } from "node:stream";
import { prisma } from "@/backend/prisma";
import { istDateKey } from "@/shared/time";
import { writeAudit } from "@/backend/audit";
import type { RoleValue } from "@/shared/permissions";
import { DUPLICATE_WINDOW_MS } from "@/backend/punch";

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

/** IST wall-clock components → instant; null when a component is out of range (31/02, 25:00). */
function istWallClock(year: number, month: number, day: number, hour: number, minute: number, second: number): Date | null {
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) return null;
  const utc = Date.UTC(year, month - 1, day, hour, minute, second);
  const check = new Date(utc);
  // Rejects a day that does not exist in that month instead of rolling it into the next one.
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
  return new Date(utc - 330 * 60_000);
}

/**
 * An .xlsx date cell carries the wall-clock time the machine printed, which exceljs returns labelled
 * as UTC (Excel has no time zone). Biometric exports are IST, so read those components as IST.
 */
export function excelCellToIst(value: Date): Date | null {
  return istWallClock(value.getUTCFullYear(), value.getUTCMonth() + 1, value.getUTCDate(), value.getUTCHours(), value.getUTCMinutes(), value.getUTCSeconds());
}

/** Robust date parsing for machine timestamps. Times without an explicit offset are IST, on any server. */
export function parseMachineTimestamp(dateStr: string, timeStr?: string): Date | null {
  if (!dateStr) return null;

  let combined = dateStr.trim();
  if (timeStr && timeStr.trim()) {
    combined = `${combined} ${timeStr.trim()}`;
  }

  // DD/MM/YYYY or DD-MM-YYYY [HH:mm[:ss]] in IST (+05:30)
  const dmyMatch = combined.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (dmyMatch) {
    return istWallClock(Number(dmyMatch[3]), Number(dmyMatch[2]), Number(dmyMatch[1]), Number(dmyMatch[4] ?? 0), Number(dmyMatch[5] ?? 0), Number(dmyMatch[6] ?? 0));
  }

  // YYYY-MM-DD or YYYY/MM/DD [HH:mm[:ss]] (space or ISO "T") in IST (+05:30)
  const ymdMatch = combined.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?$/);
  if (ymdMatch) {
    return istWallClock(Number(ymdMatch[1]), Number(ymdMatch[2]), Number(ymdMatch[3]), Number(ymdMatch[4] ?? 0), Number(ymdMatch[5] ?? 0), Number(ymdMatch[6] ?? 0));
  }

  const standard = new Date(combined);
  if (isNaN(standard.getTime())) return null;
  // An explicit offset ("Z", "+05:30", "GMT") is an exact instant.
  if (/\d:\d{2}(?::\d{2}(?:\.\d+)?)?\s*(?:Z|[+-]\d{2}:?\d{2})$/i.test(combined) || /\b(?:GMT|UTC)\b/i.test(combined)) return standard;
  // Anything else ("Dec 5 2026 7:00 AM") was read in the server's time zone: re-read its
  // wall-clock as IST so the result does not depend on where the server runs.
  return istWallClock(standard.getFullYear(), standard.getMonth() + 1, standard.getDate(), standard.getHours(), standard.getMinutes(), standard.getSeconds());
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
    // Keep date text as text: exceljs would turn it into a Date in the server's local time zone.
    // Numbers still become numbers, as before.
    await workbook.csv.read(stream, {
      map: (datum: string) => (datum === "" ? null : datum.trim() !== "" && Number.isFinite(Number(datum)) ? Number(datum) : datum),
    });
  } else {
    await workbook.xlsx.load(buffer as unknown as Parameters<typeof workbook.xlsx.load>[0]);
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

    const rawTime = row.getCell(timeCol).value;
    let parsedDate: Date | null = null;

    if (rawTime instanceof Date) {
      parsedDate = excelCellToIst(rawTime);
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
    for (const [_, rawDayPunches] of grouped) {
      const member = rawDayPunches[0]!.member;

      // Collapse repeat AUTO taps (a double press on the reader is seconds apart, rarely identical)
      // before IN/OUT pairing, with the same window the live gate uses.
      const dayPunches: typeof rawDayPunches = [];
      for (const item of rawDayPunches) {
        const prev = dayPunches[dayPunches.length - 1];
        if (
          prev &&
          item.punch.direction === "AUTO" &&
          prev.punch.direction === "AUTO" &&
          item.punch.timestamp.getTime() - prev.punch.timestamp.getTime() < DUPLICATE_WINDOW_MS
        ) {
          result.skippedDuplicateCount++;
          continue;
        }
        dayPunches.push(item);
      }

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
