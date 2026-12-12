import { round2 } from "@/shared/payments";
import { istDateKey } from "@/shared/time";

export const MAX_PAYROLL_AMOUNT = 10_000_000;

export type PayeeType = "TRAINER" | "STAFF";

export interface PayrollPaid {
  id: string;
  baseSalary: number;
  commission: number;
  bonus: number;
  bonusNote: string | null;
  total: number;
  paymentMode: string;
  paidAt: Date;
}

export interface PayrollRow {
  /** "TRAINER:<id>" or "STAFF:<id>" */
  key: string;
  type: PayeeType;
  id: string;
  name: string;
  roleLabel: string;
  salary: number;
  commission: number;
  /** PT sessions delivered in the month (trainers). */
  sessions: number;
  /** Commission still waiting on sessions not yet delivered (trainers). */
  pendingCommission: number;
  commissionPercent: number | null;
  payType: PayType;
  monthlyRate: number;
  dailyRate: number;
  /** Days this month the salary covers, and the days in the month. */
  days: number;
  monthDays: number;
  /** "YYYY-MM-DD" */
  joinedOn: string | null;
  leftOn: string | null;
  paid: PayrollPaid | null;
}

export function payrollTotal(salary: number, commission: number, bonus: number): number {
  return round2(salary + commission + bonus);
}

export type PayType = "MONTHLY" | "DAILY";

/** How one person is paid and when they worked here. */
export interface PayTerms {
  payType: PayType;
  monthlyRate: number;
  dailyRate: number;
  joinedOn: Date;
  /** Last working day; null while still employed. */
  leftOn: Date | null;
}

export function daysInMonth(month: string): number {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/**
 * Calendar days of an IST month ("YYYY-MM") the person was employed. A daily-rate worker is only
 * owed for days already reached, so for them the count stops at `today`.
 */
export function payableDays(terms: PayTerms, month: string, today: Date = new Date()): number {
  const first = `${month}-01`;
  let last = `${month}-${String(daysInMonth(month)).padStart(2, "0")}`;
  const todayKey = istDateKey(today);
  if (month > todayKey.slice(0, 7)) return 0;
  if (terms.payType === "DAILY" && todayKey < last) last = todayKey;
  const joined = istDateKey(terms.joinedOn);
  const left = terms.leftOn ? istDateKey(terms.leftOn) : last;
  const from = joined > first ? joined : first;
  const to = left < last ? left : last;
  return to < from ? 0 : Number(to.slice(8)) - Number(from.slice(8)) + 1;
}

/** Salary for `days` of that month: monthly pay is shared over the month's calendar days. */
export function salaryForDays(terms: PayTerms, month: string, days: number): number {
  return terms.payType === "DAILY" ? round2(terms.dailyRate * days) : round2((terms.monthlyRate * days) / daysInMonth(month));
}

/**
 * Pay dates to set when someone is switched back on. Within two days it was a slip, so their joining
 * date stays; after a real break a new stretch of work starts today.
 */
export function rejoinDates(leftOn: Date | null, now: Date = new Date()): { leftOn: null; joinedOn?: Date } {
  return leftOn && now.getTime() - leftOn.getTime() <= 2 * 86_400_000 ? { leftOn: null } : { leftOn: null, joinedOn: now };
}

/** Terms from a staff or trainer record. Without a joining date, the day the record was created counts. */
export function payTerms(person: { payType: string; dailyRate: number; joinedOn: Date | null; leftOn: Date | null; createdAt: Date; isActive: boolean }, monthlyRate: number): PayTerms {
  const joinedOn = person.joinedOn ?? person.createdAt;
  // Someone switched off before last working days were recorded earns nothing further.
  const leftOn = person.leftOn ?? (person.isActive ? null : new Date(joinedOn.getTime() - 86_400_000));
  return { payType: person.payType === "DAILY" ? "DAILY" : "MONTHLY", monthlyRate, dailyRate: person.dailyRate, joinedOn, leftOn };
}
