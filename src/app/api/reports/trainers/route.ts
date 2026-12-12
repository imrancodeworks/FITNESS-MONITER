import { log } from "@/backend/logger";
import { NextResponse, type NextRequest } from "next/server";
import { staffForRoute } from "@/backend/auth-guard";
import { getCurrentGym } from "@/backend/gym";
import { istMonthRange } from "@/backend/trainer-stats";
import { getPayroll, rowTotal } from "@/backend/payroll";
import { round2 } from "@/shared/payments";
import { guardFeatureForApi } from "@/backend/feature-flags";

export const dynamic = "force-dynamic";

/** Quote a CSV cell and neutralise spreadsheet formula injection (=, +, -, @). */
function cell(value: string | number): string {
  let s = typeof value === "number" ? value.toFixed(2).replace(/\.00$/, "") : value;
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Salary sheet export: GET /api/reports/trainers?month=YYYY-MM */
export async function GET(req: NextRequest) {
  const auth = await staffForRoute("payroll.view");
  if (!auth.ok) return auth.response;

  try {
    const gym = await getCurrentGym();
    const guard = await guardFeatureForApi(gym.id, "trainer_payroll");
    if (guard) return guard;

    const range = istMonthRange(req.nextUrl.searchParams.get("month") ?? undefined);
    const rows = await getPayroll(gym.id, range);

    const header = ["Employee", "Role", "Salary (INR)", "PT Sessions Completed", "PT Commission (INR)", "Bonus (INR)", "Total (INR)", "Status", "Paid By"];
    const salary = (r: (typeof rows)[number]) => r.paid?.baseSalary ?? r.salary;
    const commission = (r: (typeof rows)[number]) => r.paid?.commission ?? r.commission;
    const bonus = (r: (typeof rows)[number]) => r.paid?.bonus ?? 0;
    const lines = rows.map((r) =>
      [r.name, r.roleLabel, salary(r), r.sessions, commission(r), bonus(r), rowTotal(r), r.paid ? "Paid" : "Not paid", r.paid?.paymentMode ?? ""]
        .map(cell)
        .join(","),
    );
    const sum = (f: (r: (typeof rows)[number]) => number) => round2(rows.reduce((a, r) => a + f(r), 0));
    lines.push(["TOTAL", "", sum(salary), sum((r) => r.sessions), sum(commission), sum(bonus), sum(rowTotal), "", ""].map(cell).join(","));

    // UTF-8 BOM so Excel renders ₹ and Indian names correctly.
    const csv = `﻿${[cell(`${gym.name} — Salary Sheet — ${range.label}`), header.map(cell).join(","), ...lines].join("\r\n")}\r\n`;
    const filename = `payroll-${range.key}.csv`;
    return new NextResponse(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (err) {
    log.error("api.reports.trainers", "export failed", err);
    return NextResponse.json({ error: "Export failed" }, { status: 500 });
  }
}
