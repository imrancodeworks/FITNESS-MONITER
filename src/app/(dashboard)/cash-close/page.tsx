import { connection } from "next/server";
import { requirePageCapability } from "@/backend/auth-guard";
import { getCurrentGym } from "@/backend/gym";
import { requireFeatureForPage } from "@/backend/feature-flags";
import { can } from "@/shared/permissions";
import { prisma } from "@/backend/prisma";
import { 
  getCurrentShiftWindow, 
  calculateShiftExpectedCash, 
  calculateShiftCashPaidOut,
  getCashCloseHistory,
  type CashCloseHistoryRow 
} from "@/backend/cash-close";
import { formatIst } from "@/shared/ist-date";
import CashCloseForm from "@/frontend/components/cash-close/CashCloseForm";
import Link from "next/link";
import { 
  Banknote, 
  Clock, 
  ChevronLeft, 
  ChevronRight, 
  ShieldAlert, 
  CheckCircle,
  AlertTriangle,
  History
} from "lucide-react";

interface PageProps {
  searchParams: Promise<{
    page?: string;
  }>;
}

export default async function CashClosePage({ searchParams }: PageProps) {
  await connection();
  const ctx = await requirePageCapability("desk.operate");
  const gym = await getCurrentGym();
  await requireFeatureForPage(gym.id, "cash_drawer_close");

  const isManager = can(ctx, "finance.view");
  const sp = await searchParams;
  const page = Math.max(1, parseInt(sp.page || "1", 10) || 1);

  // Blind close rule: expected cash and variance history are strictly withheld from non-managers
  let liveShiftExpected: number | null = null;
  let shiftWindowStart: Date | null = null;
  let historyData: { rows: CashCloseHistoryRow[]; totalCount: number; totalPages: number; page: number; pageSize: number } | null = null;

  if (isManager) {
    const shiftWindow = await getCurrentShiftWindow(gym.id);
    shiftWindowStart = shiftWindow.windowStart;
    liveShiftExpected = await calculateShiftExpectedCash(
      prisma,
      gym.id,
      shiftWindow.windowStart,
      shiftWindow.windowEnd
    );
    liveShiftExpected = Math.round((liveShiftExpected - (await calculateShiftCashPaidOut(prisma, gym.id, shiftWindow.windowStart, shiftWindow.windowEnd))) * 100) / 100;
    historyData = await getCashCloseHistory(gym.id, { page, pageSize: 25 });
  }

  return (
    <div className="space-y-8 max-w-6xl mx-auto">
      {/* Header */}
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground flex items-center gap-2.5">
          <Banknote className="h-7 w-7 text-brand-500" />
          Cash Drawer Shift Settlement
        </h1>
        <p className="text-sm text-muted-foreground mt-1">
          Perform blind shift cash close and verify drawer currency against registered cash receipts.
        </p>
      </div>

      {/* Manager-only live summary cards */}
      {isManager && liveShiftExpected !== null && shiftWindowStart && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="rounded-xl border border-border bg-card p-5 shadow-sm">
            <div className="flex items-center justify-between text-xs text-muted-foreground mb-1">
              <span className="font-medium">Active Shift Window</span>
              <Clock className="h-4 w-4 text-brand-400" />
            </div>
            <p className="text-base font-semibold text-foreground">
              Since {formatIst(shiftWindowStart, "dd MMM yyyy, hh:mm a")}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Collections accumulate until sealed by next shift close.
            </p>
          </div>

          <div className="rounded-xl border border-border bg-card p-5 shadow-sm">
            <div className="flex items-center justify-between text-xs text-muted-foreground mb-1">
              <span className="font-medium">Expected Drawer Cash (System Registered)</span>
              <Banknote className="h-4 w-4 text-emerald-400" />
            </div>
            <p className="text-2xl font-bold text-emerald-400 tabular-nums">
              ₹{liveShiftExpected.toLocaleString("en-IN")}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Cash received minus cash paid for expenses and salaries in this shift.
            </p>
          </div>
        </div>
      )}

      {/* Blind Close Form */}
      <CashCloseForm isManager={isManager} />

      {/* Manager-only Shift Close History */}
      {isManager && historyData && (
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold text-foreground flex items-center gap-2">
              <History className="h-5 w-5 text-muted-foreground" />
              Settlement &amp; Variance History
            </h2>
            <span className="text-xs text-muted-foreground">
              Total {historyData.totalCount} shift closures recorded
            </span>
          </div>

          <div className="rounded-xl border border-border bg-card overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-border bg-muted/40 text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                  <tr>
                    <th className="px-4 py-3">Closed At</th>
                    <th className="px-4 py-3">Shift Window</th>
                    <th className="px-4 py-3">Staff Member</th>
                    <th className="px-4 py-3 text-right">Counted Cash</th>
                    <th className="px-4 py-3 text-right">Expected Cash</th>
                    <th className="px-4 py-3 text-right">Variance</th>
                    <th className="px-4 py-3">Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {historyData.rows.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-xs text-muted-foreground">
                        No shift closures recorded yet.
                      </td>
                    </tr>
                  ) : (
                    historyData.rows.map((row) => {
                      const isBalanced = Math.abs(row.variance) < 0.01;
                      const isShortage = row.variance < -0.01;
                      const isSurplus = row.variance > 0.01;

                      return (
                        <tr key={row.id} className="hover:bg-muted/30 transition-colors">
                          <td className="px-4 py-3 text-xs">
                            <div className="font-medium text-foreground">
                              {formatIst(row.closedAt, "dd MMM yyyy")}
                            </div>
                            <div className="text-muted-foreground">
                              {formatIst(row.closedAt, "hh:mm a")}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-xs text-muted-foreground">
                            {formatIst(row.windowStart, "hh:mm a")} – {formatIst(row.windowEnd, "hh:mm a")}
                          </td>
                          <td className="px-4 py-3 text-xs">
                            <div className="font-medium text-foreground">{row.closedBy.name}</div>
                            <div className="text-muted-foreground">{row.closedBy.role}</div>
                          </td>
                          <td className="px-4 py-3 text-right font-medium text-foreground tabular-nums">
                            ₹{row.countedCash.toLocaleString("en-IN")}
                          </td>
                          <td className="px-4 py-3 text-right text-muted-foreground tabular-nums">
                            ₹{row.expectedCash.toLocaleString("en-IN")}
                            {row.cashPaidOut > 0 && <div className="text-xs">after ₹{row.cashPaidOut.toLocaleString("en-IN")} paid out</div>}
                          </td>
                          <td className="px-4 py-3 text-right tabular-nums">
                            {isBalanced && (
                              <span className="inline-flex items-center gap-1 rounded bg-emerald-500/10 px-2 py-0.5 text-xs font-semibold text-emerald-400 border border-emerald-500/20">
                                <CheckCircle className="h-3 w-3" /> Exact ₹0
                              </span>
                            )}
                            {isShortage && (
                              <span className="inline-flex items-center gap-1 rounded bg-rose-500/10 px-2 py-0.5 text-xs font-bold text-rose-400 border border-rose-500/20">
                                <AlertTriangle className="h-3 w-3" /> -₹{Math.abs(row.variance).toLocaleString("en-IN")} Short
                              </span>
                            )}
                            {isSurplus && (
                              <span className="inline-flex items-center gap-1 rounded bg-blue-500/10 px-2 py-0.5 text-xs font-semibold text-blue-400 border border-blue-500/20">
                                +₹{row.variance.toLocaleString("en-IN")} Over
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-xs text-muted-foreground max-w-xs truncate" title={row.notes || ""}>
                            {row.notes || "—"}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination */}
            {historyData.totalPages > 1 && (
              <div className="flex items-center justify-between border-t border-border px-4 py-3 bg-muted/20 text-xs">
                <span className="text-muted-foreground">
                  Showing {(historyData.page - 1) * historyData.pageSize + 1}–
                  {Math.min(historyData.page * historyData.pageSize, historyData.totalCount)} of{" "}
                  {historyData.totalCount} records
                </span>
                <div className="flex items-center gap-1">
                  <Link prefetch={false}
                    href={`/cash-close?page=${historyData.page - 1}`}
                    aria-disabled={historyData.page <= 1}
                    className={`inline-flex items-center gap-1 rounded px-2.5 py-1 font-medium border border-border ${
                      historyData.page <= 1
                        ? "pointer-events-none opacity-40"
                        : "hover:bg-muted text-foreground"
                    }`}
                  >
                    <ChevronLeft className="h-3.5 w-3.5" /> Previous
                  </Link>
                  <span className="px-2 text-muted-foreground">
                    Page {historyData.page} of {historyData.totalPages}
                  </span>
                  <Link prefetch={false}
                    href={`/cash-close?page=${historyData.page + 1}`}
                    aria-disabled={historyData.page >= historyData.totalPages}
                    className={`inline-flex items-center gap-1 rounded px-2.5 py-1 font-medium border border-border ${
                      historyData.page >= historyData.totalPages
                        ? "pointer-events-none opacity-40"
                        : "hover:bg-muted text-foreground"
                    }`}
                  >
                    Next <ChevronRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
