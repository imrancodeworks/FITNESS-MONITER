import { Prisma } from "@prisma/client";
import { istDayDiff, formatIst, istStartOfDay } from "@/shared/ist-date";
import { requirePageCapability } from "@/backend/auth-guard";
import { getCurrentGym } from "@/backend/gym";
import { prisma } from "@/backend/prisma";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Search } from "lucide-react";

import { connection } from "next/server";
import WhatsAppButton from "@/frontend/components/WhatsAppButton";
import { deskReminderText, waMeLink } from "@/shared/messages";
import { formatINR } from "@/shared/payments";
import { getAppBaseUrl, publicPayUrl } from "@/backend/receipt-link";
import { shouldMaskPhones, formatMemberPhone } from "@/backend/phone-mask";

function reminderLink(
  gym: { name: string; upiId: string },
  m: { id: string; endDate: Date; member: { fullName: string; phoneNumber: string } },
  amount: number,
  now: Date,
  baseUrl: string,
): string | null {
  // Signed tap-to-pay page — clickable in WhatsApp, unlike a raw upi:// link.
  let upiLink: string | null = null;
  if (gym.upiId && amount > 0) {
    try {
      upiLink = publicPayUrl(baseUrl, m.id);
    } catch {
      upiLink = null;
    }
  }
  const text = deskReminderText({
    memberName: m.member.fullName,
    gymName: gym.name,
    dateLabel: formatIst(m.endDate, "dd MMM yyyy"),
    isPast: m.endDate < istStartOfDay(now),
    amount,
    upiLink,
  });
  return waMeLink(m.member.phoneNumber, text);
}

export default async function UnpaidMembersPage({ searchParams }: PageProps<"/unpaid">) {
  await connection();
  const ctx = await requirePageCapability("desk.operate");
  const gym = await getCurrentGym();
  const isMasked = await shouldMaskPhones(gym.id, ctx);
  const baseUrl = await getAppBaseUrl();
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
  const now = new Date();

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
      0::float AS "totalPaid",
      (m.fee + COALESCE(m."admissionFee", 0) - COALESCE(m.discount, 0))::float AS "outstandingBalance",
      COUNT(*) OVER()::int AS "fullCount"
    FROM "Membership" m
    LEFT JOIN (
      SELECT pa."membershipId", SUM(pa.amount) AS paid
      FROM "PaymentAllocation" pa
      JOIN "Payment" p ON p.id = pa."paymentId"
      WHERE p."isReversed" = false AND p."gymId" = ${gym.id}
      GROUP BY pa."membershipId"
    ) alloc ON alloc."membershipId" = m.id
    WHERE m."gymId" = ${gym.id}
      AND COALESCE(alloc.paid, 0) = 0
      AND EXISTS (SELECT 1 FROM "Member" live WHERE live.id = m."memberId" AND live."isArchived" = false)
      AND (m.fee + COALESCE(m."admissionFee", 0) - COALESCE(m.discount, 0)) > 0
      ${searchClause}
    ORDER BY "outstandingBalance" DESC
    LIMIT ${pageSize} OFFSET ${skip}`;

  const totalCount = rows[0]?.fullCount ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));

  // Load member and plan details for current page only using explicit select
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
      <div className="flex items-center justify-between">
        <h1 className="text-3xl font-bold tracking-tight text-rose-500">Unpaid Members</h1>
        <div className="text-sm text-muted-foreground">
          Total {totalCount} records
        </div>
      </div>

      <div className="rounded-xl border border-border bg-card">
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
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left whitespace-nowrap">
            <thead className="text-xs uppercase bg-zinc-50/50 dark:bg-zinc-900/50 text-zinc-500 border-b border-border">
              <tr>
                <th className="px-4 py-3 font-medium">Member ID</th>
                <th className="px-4 py-3 font-medium">Name</th>
                <th className="px-4 py-3 font-medium">Phone</th>
                <th className="px-4 py-3 font-medium">Plan</th>
                <th className="px-4 py-3 font-medium">Dates</th>
                <th className="px-4 py-3 font-medium text-right">Fee</th>
                <th className="px-4 py-3 font-medium text-right">Paid</th>
                <th className="px-4 py-3 font-medium text-right text-rose-500">Balance</th>
                <th className="px-4 py-3 font-medium text-center">Payment Status</th>
                <th className="px-4 py-3 font-medium text-center">Days Unpaid</th>
                <th className="px-4 py-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={11} className="px-4 py-8 text-center text-zinc-500">
                    No unpaid memberships found. All clear!
                  </td>
                </tr>
              ) : rows.map((m) => {
                const det = detailMap.get(m.id);
                const member = det?.member;
                const planName = det?.plan?.name || "Custom";
                const diffDays = istDayDiff(m.startDate, now);
                const daysUnpaid = diffDays > 0 ? diffDays : 0;
                
                return (
                  <tr key={m.id} className="hover:bg-zinc-50/50 dark:hover:bg-zinc-900/50 transition-colors">
                    <td className="px-4 py-3 font-medium">{member?.memberId ?? "—"}</td>
                    <td className="px-4 py-3">{member?.fullName ?? "—"}</td>
                    <td className="px-4 py-3 tabular-nums">{member?.phoneNumber ? formatMemberPhone(member.phoneNumber, isMasked) : "—"}</td>
                    <td className="px-4 py-3">{planName}</td>
                    <td className="px-4 py-3 text-xs text-zinc-500">
                      {formatIst(m.startDate, 'dd MMM yy')} - {formatIst(m.endDate, 'dd MMM yy')}
                    </td>
                    <td className="px-4 py-3 text-right">{formatINR(m.totalDue)}</td>
                    <td className="px-4 py-3 text-right">{formatINR(m.totalPaid)}</td>
                    <td className="px-4 py-3 text-right font-bold text-rose-500">{formatINR(m.outstandingBalance)}</td>
                    <td className="px-4 py-3 text-center">
                      <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-rose-100 text-rose-800 dark:bg-rose-900/30 dark:text-rose-400">
                        Unpaid
                      </span>
                    </td>
                    <td className="px-4 py-3 text-center font-medium">
                      {daysUnpaid} days
                    </td>
                    <td className="px-4 py-3 text-right space-x-3">
                      {member && (
                        <>
                          <WhatsAppButton href={isMasked ? null : reminderLink(gym, { id: m.id, endDate: m.endDate, member }, m.outstandingBalance, now, baseUrl)} />
                          <Link prefetch={false} 
                            href={`/payments/new?membershipId=${m.id}`}
                            className="text-emerald-500 hover:text-emerald-600 font-medium text-sm"
                          >
                            Record Payment
                          </Link>
                          <Link prefetch={false} 
                            href={`/members/${member.id}`}
                            className="text-brand-500 hover:text-brand-600 font-medium text-sm"
                          >
                            View Details
                          </Link>
                        </>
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
                href={`/unpaid?page=${page - 1}${q ? `&q=${encodeURIComponent(q)}` : ""}`}
                className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-border text-xs ${page <= 1 ? "pointer-events-none opacity-50" : "hover:bg-muted"}`}
              >
                <ChevronLeft className="h-3.5 w-3.5" /> Previous
              </Link>
              <span className="tabular font-medium text-zinc-400">
                Page {page} of {totalPages}
              </span>
              <Link prefetch={false}
                href={`/unpaid?page=${page + 1}${q ? `&q=${encodeURIComponent(q)}` : ""}`}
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
