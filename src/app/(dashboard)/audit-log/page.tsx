import { ROLE_LABELS } from "@/shared/permissions";
import { connection } from "next/server";
import { requirePageCapability } from "@/backend/auth-guard";
import { getCurrentGym } from "@/backend/gym";
import { prisma } from "@/backend/prisma";
import { getAuditLogs, type AuditLogRow } from "@/backend/audit-viewer";
import { formatIst } from "@/shared/ist-date";
import Link from "next/link";
import { 
  ShieldCheck, 
  Filter, 
  RotateCcw, 
  ChevronLeft, 
  ChevronRight, 
  User, 
  Activity,
  Calendar,
  Layers
} from "lucide-react";

interface PageProps {
  searchParams: Promise<{
    action?: string;
    actorId?: string;
    startDate?: string;
    endDate?: string;
    page?: string;
  }>;
}

export default async function AuditLogPage({ searchParams }: PageProps) {
  await connection();
  // Strictly manager/owner capability (Trainer & Front Desk are rejected)
  const ctx = await requirePageCapability("finance.view");
  const gym = await getCurrentGym();

  const sp = await searchParams;
  const action = sp.action || "";
  const actorId = sp.actorId || "";
  const startDate = sp.startDate || "";
  const endDate = sp.endDate || "";
  const page = Math.max(1, parseInt(sp.page || "1", 10) || 1);

  const [users, actionRows, auditData] = await Promise.all([
    prisma.user.findMany({
      where: { gymId: gym.id },
      select: { id: true, name: true, role: true },
      orderBy: { name: "asc" },
    }),
    prisma.auditLog.findMany({
      where: { gymId: gym.id },
      distinct: ["action"],
      select: { action: true },
      orderBy: { action: "asc" },
      take: 100,
    }),
    getAuditLogs(gym.id, {
      action,
      actorId,
      startDate,
      endDate,
      page,
      pageSize: 30,
    }),
  ]);

  const distinctActions = actionRows.map((a) => a.action);

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* Header */}
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground flex items-center gap-2.5">
          <ShieldCheck className="h-7 w-7 text-brand-500" />
          Audit Trail &amp; Activity Log
        </h1>
        <p className="text-sm text-muted-foreground mt-1">
          Cryptographically enforced, append-only ledger of all administrative changes, shift settlements, and member mutations.
        </p>
      </div>

      {/* Filter Bar */}
      <form method="get" className="rounded-xl border border-border bg-card p-4 shadow-sm">
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
          <div>
            <label htmlFor="action" className="block text-xs font-medium text-muted-foreground mb-1">
              Action Type
            </label>
            <select
              id="action"
              name="action"
              defaultValue={action}
              className="w-full rounded-md border border-input bg-background px-3 py-1.5 text-xs text-foreground focus:border-brand-500 focus:outline-none"
            >
              <option value="">All Actions</option>
              {distinctActions.map((act) => (
                <option key={act} value={act}>
                  {act}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="actorId" className="block text-xs font-medium text-muted-foreground mb-1">
              Staff Member (Actor)
            </label>
            <select
              id="actorId"
              name="actorId"
              defaultValue={actorId}
              className="w-full rounded-md border border-input bg-background px-3 py-1.5 text-xs text-foreground focus:border-brand-500 focus:outline-none"
            >
              <option value="">All Staff</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} ({ROLE_LABELS[u.role]})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="startDate" className="block text-xs font-medium text-muted-foreground mb-1">
              From Date (IST)
            </label>
            <input
              id="startDate"
              name="startDate"
              type="date"
              defaultValue={startDate}
              className="w-full rounded-md border border-input bg-background px-3 py-1.5 text-xs text-foreground focus:border-brand-500 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="endDate" className="block text-xs font-medium text-muted-foreground mb-1">
              To Date (IST)
            </label>
            <input
              id="endDate"
              name="endDate"
              type="date"
              defaultValue={endDate}
              className="w-full rounded-md border border-input bg-background px-3 py-1.5 text-xs text-foreground focus:border-brand-500 focus:outline-none"
            />
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 pt-3 border-t border-border/60 mt-3">
          <Link prefetch={false}
            href="/audit-log"
            className="inline-flex items-center gap-1 rounded-md border border-border px-3 py-1.5 text-xs font-medium text-muted-foreground hover:bg-muted transition-colors"
          >
            <RotateCcw className="h-3.5 w-3.5" /> Reset
          </Link>
          <button
            type="submit"
            className="inline-flex items-center gap-1 rounded-md bg-brand-500 px-4 py-1.5 text-xs font-semibold text-white hover:bg-brand-600 transition-colors"
          >
            <Filter className="h-3.5 w-3.5" /> Apply Filters
          </button>
        </div>
      </form>

      {/* Audit Log Table */}
      <div className="rounded-xl border border-border bg-card overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border bg-muted/40 text-xs font-semibold text-muted-foreground uppercase tracking-wider">
              <tr>
                <th className="px-4 py-3">Timestamp (IST)</th>
                <th className="px-4 py-3">Actor / Staff</th>
                <th className="px-4 py-3">Action</th>
                <th className="px-4 py-3">Entity</th>
                <th className="px-4 py-3">State Changes (Sanitized)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {auditData.rows.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-12 text-center text-xs text-muted-foreground">
                    No audit records match the selected filters.
                  </td>
                </tr>
              ) : (
                auditData.rows.map((row) => (
                  <tr key={row.id} className="hover:bg-muted/30 transition-colors">
                    <td className="px-4 py-3 text-xs align-top whitespace-nowrap">
                      <div className="font-semibold text-foreground">
                        {formatIst(row.createdAt, "dd MMM yyyy")}
                      </div>
                      <div className="text-muted-foreground">
                        {formatIst(row.createdAt, "hh:mm:ss a")}
                      </div>
                      {row.ip && (
                        <div className="text-[10px] text-muted-foreground font-mono mt-0.5">
                          IP: {row.ip}
                        </div>
                      )}
                    </td>

                    <td className="px-4 py-3 text-xs align-top whitespace-nowrap">
                      <div className="font-semibold text-foreground">
                        {row.actorName || "System Automation"}
                      </div>
                      <div className="text-muted-foreground text-[11px]">
                        {ROLE_LABELS[row.actorRole as keyof typeof ROLE_LABELS] ?? row.actorRole ?? "System"}
                      </div>
                    </td>

                    <td className="px-4 py-3 text-xs align-top">
                      <span className="inline-flex items-center rounded-md bg-brand-500/10 px-2 py-0.5 text-xs font-mono font-medium text-brand-400 border border-brand-500/20">
                        {row.action}
                      </span>
                    </td>

                    <td className="px-4 py-3 text-xs align-top">
                      <div className="font-medium text-foreground">
                        {row.entity || "—"}
                      </div>
                      {row.entityId && (
                        <div className="text-[11px] font-mono text-muted-foreground truncate max-w-[140px]" title={row.entityId}>
                          {row.entityId}
                        </div>
                      )}
                    </td>

                    <td className="px-4 py-3 text-xs align-top max-w-md">
                      <div className="space-y-1">
                        {row.before != null && (
                          <details className="cursor-pointer text-[11px]">
                            <summary className="font-medium text-amber-400 hover:text-amber-300">
                              Before State
                            </summary>
                            <pre className="mt-1 rounded bg-slate-900 p-2 font-mono text-[10.5px] text-slate-300 overflow-x-auto border border-slate-800">
                              {JSON.stringify(row.before, null, 2)}
                            </pre>
                          </details>
                        )}
                        {row.after != null ? (
                          <details className="cursor-pointer text-[11px]" open>
                            <summary className="font-medium text-emerald-400 hover:text-emerald-300">
                              After State
                            </summary>
                            <pre className="mt-1 rounded bg-slate-900 p-2 font-mono text-[10.5px] text-slate-300 overflow-x-auto border border-slate-800">
                              {JSON.stringify(row.after, null, 2)}
                            </pre>
                          </details>
                        ) : (
                          <span className="text-muted-foreground italic">—</span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        {auditData.totalPages > 1 && (
          <div className="flex items-center justify-between border-t border-border px-4 py-3 bg-muted/20 text-xs">
            <span className="text-muted-foreground">
              Showing {(auditData.page - 1) * auditData.pageSize + 1}–
              {Math.min(auditData.page * auditData.pageSize, auditData.totalCount)} of{" "}
              {auditData.totalCount} audit events
            </span>
            <div className="flex items-center gap-1">
              <Link prefetch={false}
                href={`/audit-log?action=${encodeURIComponent(action)}&actorId=${encodeURIComponent(actorId)}&startDate=${startDate}&endDate=${endDate}&page=${auditData.page - 1}`}
                aria-disabled={auditData.page <= 1}
                className={`inline-flex items-center gap-1 rounded px-2.5 py-1 font-medium border border-border ${
                  auditData.page <= 1
                    ? "pointer-events-none opacity-40"
                    : "hover:bg-muted text-foreground"
                }`}
              >
                <ChevronLeft className="h-3.5 w-3.5" /> Previous
              </Link>
              <span className="px-2 text-muted-foreground">
                Page {auditData.page} of {auditData.totalPages}
              </span>
              <Link prefetch={false}
                href={`/audit-log?action=${encodeURIComponent(action)}&actorId=${encodeURIComponent(actorId)}&startDate=${startDate}&endDate=${endDate}&page=${auditData.page + 1}`}
                aria-disabled={auditData.page >= auditData.totalPages}
                className={`inline-flex items-center gap-1 rounded px-2.5 py-1 font-medium border border-border ${
                  auditData.page >= auditData.totalPages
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
    </div>
  );
}
