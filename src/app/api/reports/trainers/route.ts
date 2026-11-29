import { log } from "@/lib/logger";
import { NextResponse, type NextRequest } from "next/server";
import { staffForRoute } from "@/lib/auth-guard";
import { getCurrentGym } from "@/lib/gym";
import { istMonthRange, trainerMonthStats } from "@/lib/trainer-stats";
import { round2 } from "@/lib/payments";
import { guardFeatureForApi } from "@/lib/feature-flags";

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
    const rows = await trainerMonthStats(gym.id, range);

    const header = [
      "Trainer",
      "Phone",
      "Status",
      "Base Salary (INR)",
      "PT Sessions Completed",
      "PT Packages Sold",
      "PT Package Revenue (INR)",
      "PT Fees Collected (INR)",
      "Commission %",
      "Commission Earned (INR)",
      "Net Payout (INR)",
    ];
    const lines = rows.map((r) =>
      [
        r.name,
        r.phone,
        r.isActive ? "Active" : "Inactive",
        r.isActive ? r.baseSalary : 0,
        r.sessionsCompleted,
        r.packagesSold,
        r.packageRevenue,
        r.ptCollected,
        r.commissionPercent,
        r.commissionEarned,
        r.netPayout,
      ]
        .map(cell)
        .join(","),
    );
    const sum = (f: (r: (typeof rows)[number]) => number) => round2(rows.reduce((a, r) => a + f(r), 0));
    lines.push(
      [
        "TOTAL",
        "",
        "",
        sum((r) => (r.isActive ? r.baseSalary : 0)),
        sum((r) => r.sessionsCompleted),
        sum((r) => r.packagesSold),
        sum((r) => r.packageRevenue),
        sum((r) => r.ptCollected),
        "",
        sum((r) => r.commissionEarned),
        sum((r) => r.netPayout),
      ]
        .map(cell)
        .join(","),
    );

    // UTF-8 BOM so Excel renders ₹ and Indian names correctly.
    const csv = `﻿${[cell(`${gym.name} — Trainer Salary Sheet — ${range.label}`), header.map(cell).join(","), ...lines].join("\r\n")}\r\n`;
    const filename = `trainer-payroll-${range.key}.csv`;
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
