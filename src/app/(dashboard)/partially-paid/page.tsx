import { Prisma } from "@prisma/client";
import { formatIst } from "@/shared/ist-date";
import { requirePageCapability } from "@/backend/auth-guard";
import { getCurrentGym } from "@/backend/gym";
import { prisma } from "@/backend/prisma";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { connection } from "next/server";
import { shouldMaskPhones, formatMemberPhone } from "@/backend/phone-mask";

export default async function PartiallyPaidPage({ searchParams }: PageProps<"/partially-paid">) {
  await connection();
  const ctx = await requirePageCapability("desk.operate");
  const gym = await getCurrentGym();
  const isMasked = await shouldMaskPhones(gym.id, ctx);
  const sp = await searchParams;
  const page = Math.max(1, parseInt(typeof sp.page === "string" ? sp.page : "1", 10) || 1);
  const requestedTake = parseInt(typeof sp.take === "string" ? sp.take : "50", 10) || 50;
  const pageSize = Math.min(Math.max(1, requestedTake), 100); // Hard maximum 100
  const skip = (page - 1) * pageSize;
  const q = (typeof sp.q === "string" ? sp.q : "").trim();
  const likeQ = `%${q.replace(/[\%_]/g, (c) => `\${c}`)}%`;
  const searchClause = q
    ? Prisma.sql`AND EXISTS (SELECT 1 FROM "Member" mb WHERE mb.id = m."memberId" AND (mb."fullName" ILIKE ${likeQ} OR mb."memberId" ILIKE ${likeQ}${isMasked ? Prisma.empty : Prisma.sql` OR mb."phoneNumber" LIKE ${likeQ}`}))`
    : Prisma.empty;

  // Optimized SQL query computing totals and balances in PostgreSQL directly
  const rows = await prisma.$queryRaw<{
    id: string;
    memberId: string;
    fee: number;
    admissionFee: number | null;
    discount: number | null;
    startDate: Date;
    endDate: Date;
    totalDue: number;
    totalPaid: number;
    outstandingBalance: number;
    lastPaymentDate: Date | null;
    fullCount: number;
  }[]>`
    SELECT
      m.id,
      m."memberId",
      m.fee,
      m."admissionFee",
      m.discount,
      m."startDate",
      m."endDate",
      (m.fee + COALESCE(m."admissionFee", 0) - COALESCE(m.discount, 0))::float AS "totalDue",
      COALESCE(alloc.paid, 0)::float AS "totalPaid",
      ((m.fee + COALESCE(m."admissionFee", 0) - COALESCE(m.discount, 0)) - COALESCE(alloc.paid, 0))::float AS "outstandingBalance",
      alloc."lastPaymentDate",
      COUNT(*) OVER()::int AS "fullCount"
    FROM "Membership" m
    JOIN (
      SELECT
        pa."membershipId",
        SUM(pa.amount) AS paid,
        MAX(p.date) AS "lastPaymentDate"
      FROM "PaymentAllocation" pa
      JOIN "Payment" p ON p.id = pa."paymentId"
      WHERE p."isReversed" = false AND p."gymId" = ${gym.id}
      GROUP BY pa."membershipId"
    ) alloc ON alloc."membershipId" = m.id
    WHERE m."gymId" = ${gym.id}
      AND (m.fee + COALESCE(m."admissionFee", 0) - COALESCE(m.discount, 0)) - alloc.paid > 0
      AND EXISTS (SELECT 1 FROM "Member" live WHERE live.id = m."memberId" AND live."isArchived" = false)
      ${searchClause}
    ORDER BY "outstandingBalance" DESC
    LIMIT ${pageSize} OFFSET ${skip}`;

  const totalCount = rows[0]?.fullCount ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));

  // Load details for the current page only using explicit select
  const details = rows.length > 0
    ? await prisma.membership.findMany({
        where: { id: { in: rows.map((r) => r.id) } },
        select: {
          id: true,
          plan: { select: { name: true } },
          member: { select: { id: true, fullName: true, memberId: true, phoneNumber: true } },
        },
      })
    : [];

  const detailMap = new Map(details.map((d) => [d.id, d]));

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between border-b border-border pb-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-amber-500">Partially Paid</h1>
          <p className="text-muted-foreground mt-1">Members with an outstanding balance who have made at least one payment.</p>
        </div>
        <div className="text-sm text-muted-foreground">
          Total {totalCount} records
        </div>
      </div>

      <div className="rounded-xl border border-border bg-card overflow-hidden shadow-sm">
        <div className="p-4 border-b border-border flex flex-col md:flex-row items-center justify-between gap-4">
          <form method="get" className="relative flex-1 max-w-sm w-full">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-zinc-500" />
            <input 
              type="text"
              name="q"
              defaultValue={q}
              placeholder="Search by name, ID or phone..."
              className="w-full bg-background border border-border rounded-md h-9 pl-9 pr-4 text-sm focus:outline-none focus:ring-1 focus:ring-brand-500"
            />
          </form>
          {q && <Link prefetch={false} href="/partially-paid" className="inline-flex h-9 shrink-0 items-center rounded-md border border-border px-3 text-xs text-zinc-400 hover:bg-muted" aria-label="Clear search">Clear</Link>}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left whitespace-nowrap">
            <thead className="text-xs uppercase bg-muted/50 text-muted-foreground border-b border-border tracking-wider font-semibold">
              <tr>
                <th className="px-6 py-4">Member</th>
                <th className="px-6 py-4">Membership</th>
                <th className="px-6 py-4 text-right">Total Due</th>
                <th className="px-6 py-4 text-right">Amount Paid</th>
                <th className="px-6 py-4 text-right">Outstanding</th>
                <th className="px-6 py-4 text-center">Last Payment</th>
                <th className="px-6 py-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-6 py-8 text-center text-muted-foreground">
                    No partially paid memberships found.
                  </td>
                </tr>
              ) : rows.map((m) => {
                const det = detailMap.get(m.id);
                const member = det?.member;
                const planName = det?.plan?.name || "Custom";
                return (
                  <tr key={m.id} className="hover:bg-muted/30 transition-colors">
                    <td className="px-6 py-4">
                      {member ? (
                        <>
                          <Link prefetch={false} href={`/members/${member.id}`} className="font-medium hover:underline">
                            {member.fullName}
                          </Link>
                          <div className="text-xs text-muted-foreground">{member.memberId}</div>
                          <div className="text-xs text-muted-foreground tabular-nums">{formatMemberPhone(member.phoneNumber, isMasked)}</div>
                        </>
                      ) : (
                        <span>—</span>
                      )}
                    </td>
                    <td className="px-6 py-4">
                      <div className="font-medium">{planName}</div>
                      <div className="text-xs text-muted-foreground">
                        {formatIst(m.startDate, 'MMM dd, yyyy')} - {formatIst(m.endDate, 'MMM dd, yyyy')}
                      </div>
                    </td>
                    <td className="px-6 py-4 text-right font-medium">₹{m.totalDue}</td>
                    <td className="px-6 py-4 text-right font-medium text-emerald-600">₹{m.totalPaid}</td>
                    <td className="px-6 py-4 text-right font-bold text-amber-500">₹{m.outstandingBalance}</td>
                    <td className="px-6 py-4 text-center text-muted-foreground">
                      {m.lastPaymentDate ? formatIst(m.lastPaymentDate, 'MMM dd, yyyy') : "N/A"}
                    </td>
                    <td className="px-6 py-4 text-right space-x-3">
                      {member && (
                        <Link prefetch={false} 
                          href={`/members/${member.id}`}
                          className="inline-flex items-center justify-center rounded-md text-xs font-medium bg-emerald-500 text-white hover:bg-emerald-600 h-8 px-3 transition-colors"
                        >
                          Record Payment
                        </Link>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="p-4 border-t border-border flex items-center justify-between text-xs text-zinc-500">
          <div>
            Showing {rows.length > 0 ? skip + 1 : 0}–{Math.min(skip + rows.length, totalCount)} of {totalCount} records
          </div>
          {totalPages > 1 && (
            <div className="flex items-center gap-2">
              <Link prefetch={false}
                href={`/partially-paid?page=${page - 1}${q ? `&q=${encodeURIComponent(q)}` : ""}`}
                className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-border text-xs ${page <= 1 ? "pointer-events-none opacity-50" : "hover:bg-muted"}`}
              >
                <ChevronLeft className="h-3.5 w-3.5" /> Previous
              </Link>
              <span className="tabular font-medium text-zinc-400">
                Page {page} of {totalPages}
              </span>
              <Link prefetch={false}
                href={`/partially-paid?page=${page + 1}${q ? `&q=${encodeURIComponent(q)}` : ""}`}
                className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-border text-xs ${page >= totalPages ? "pointer-events-none opacity-50" : "hover:bg-muted"}`}
              >
                Next <ChevronRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
