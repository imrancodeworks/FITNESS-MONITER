// Single source of truth for India (IST, Asia/Kolkata, UTC+05:30, no DST)
// business days. Pure and client-safe: results are identical whether the
// process runs in IST (a dev laptop), UTC (a Linux VPS) or a browser, so
// activity between 00:00 and 05:30 IST never lands on the wrong day.
//
// Rule of thumb: never call date-fns `format`, `startOfDay`, `addMonths` or
// `new Date("YYYY-MM-DDT00:00:00")` on server-side business dates — use these.

import { format as dfFormat } from "date-fns";
import { IST_OFFSET_MINUTES, istDateKey as istKey, istDayDiff as dayDiff } from "@/shared/time";

const OFFSET_MS = IST_OFFSET_MINUTES * 60_000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** "YYYY-MM-DD" of the IST calendar day containing `date`. */
export function istDateKey(date: Date = new Date()): string {
  return istKey(date);
}

/** Whole IST calendar days from `from` to `to` (positive when `to` is later). */
export function istDayDiff(from: Date, to: Date): number {
  return dayDiff(from, to);
}

/** Midnight IST (as an instant) of the given "YYYY-MM-DD". */
export function istMidnight(dateKey: string): Date {
  return new Date(`${dateKey}T00:00:00+05:30`);
}

/** 00:00:00.000 IST of the day containing `date`. */
export function istStartOfDay(date: Date = new Date()): Date {
  return istMidnight(istKey(date));
}

/** 23:59:59.999 IST of the day containing `date`. */
export function istEndOfDay(date: Date = new Date()): Date {
  return new Date(istStartOfDay(date).getTime() + DAY_MS - 1);
}

/** Midnight IST today. */
export function istToday(now: Date = new Date()): Date {
  return istStartOfDay(now);
}

/** Today's IST "YYYY-MM-DD" (e.g. default value of a date input). */
export function istTodayKey(now: Date = new Date()): string {
  return istKey(now);
}

/** Parses a desk-entered "YYYY-MM-DD" as an IST calendar day; null when malformed or impossible (2026-02-30). */
export function parseIstDay(value: string | null | undefined): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const d = istMidnight(value);
  return Number.isNaN(d.getTime()) || istKey(d) !== value ? null : d;
}

// ─── Calendar arithmetic on the IST wall clock ──────────────

/** The IST wall-clock fields of an instant, read through UTC getters. */
function wall(date: Date): Date {
  return new Date(date.getTime() + OFFSET_MS);
}

function fromWall(w: Date): Date {
  return new Date(w.getTime() - OFFSET_MS);
}

/** Adds whole IST calendar days, keeping the IST time of day. */
export function istAddDays(date: Date, days: number): Date {
  const w = wall(date);
  w.setUTCDate(w.getUTCDate() + days);
  return fromWall(w);
}

/**
 * Adds IST calendar months, clamping to the month's last day
 * (31 Jan + 1 month = 28/29 Feb), keeping the IST time of day.
 */
export function istAddMonths(date: Date, months: number): Date {
  const w = wall(date);
  const day = w.getUTCDate();
  const target = new Date(Date.UTC(w.getUTCFullYear(), w.getUTCMonth() + months, 1, w.getUTCHours(), w.getUTCMinutes(), w.getUTCSeconds(), w.getUTCMilliseconds()));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return fromWall(target);
}

/**
 * Last day (inclusive) of a plan that begins on `start`. A 1-day pass starting today ends today;
 * 1 month from 12 Dec ends 11 Jan. When the target month is too short to hold the day
 * (31 Jan + 1 month) the plan runs to that month's last day.
 */
export function istPlanEnd(start: Date, length: { months: number } | { days: number }): Date {
  if ("days" in length) return istAddDays(start, length.days - 1);
  const end = istAddMonths(start, length.months);
  return wall(end).getUTCDate() < wall(start).getUTCDate() ? end : istAddDays(end, -1);
}

// ─── Display ────────────────────────────────────────────────

/**
 * date-fns `format` pattern rendered in IST regardless of the process
 * timezone (e.g. formatIst(payment.date, "dd MMM yyyy")).
 */
export function formatIst(date: Date | string | number, pattern: string): string {
  const d = date instanceof Date ? date : new Date(date);
  // Shift so the process-local wall clock shows IST, then let date-fns format it.
  const shifted = new Date(d.getTime() + OFFSET_MS + d.getTimezoneOffset() * 60_000);
  return dfFormat(shifted, pattern);
}
