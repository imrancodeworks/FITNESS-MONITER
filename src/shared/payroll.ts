import { round2 } from "@/shared/payments";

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
  paid: PayrollPaid | null;
}

export function payrollTotal(salary: number, commission: number, bonus: number): number {
  return round2(salary + commission + bonus);
}
