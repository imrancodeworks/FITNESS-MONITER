import { istDayDiff, formatIst, istStartOfDay } from "@/shared/ist-date";
import { requirePageCapability } from "@/backend/auth-guard";
import { expiryWarningDaysFor } from "@/backend/gym-settings";
import { getCurrentGym } from "@/backend/gym";
import { prisma } from "@/backend/prisma";
import { addDays } from "date-fns";
import Link from "next/link";
import { AlertTriangle, ChevronLeft, ChevronRight, Eye, RefreshCw } from "lucide-react";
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

export default async function ExpiringSoonPage({ searchParams }: PageProps<"/expiring-soon">) {
  await connection();
  const ctx = await requirePageCapability("desk.operate");
  const gym = await getCurrentGym();
  const isMasked = await shouldMaskPhones(gym.id, ctx);
  const baseUrl = await getAppBaseUrl();
  const now = new Date();
  
  const sp = await searchParams;
  const page = Math.max(1, parseInt(typeof sp.page === "string" ? sp.page : "1", 10) || 1);
  const requestedTake = parseInt(typeof sp.take === "string" ? sp.take : "50", 10) || 50;
  const pageSize = Math.min(Math.max(1, requestedTake), 100); // Hard maximum 100
  const skip = (page - 1) * pageSize;

  // Read expiry warning days from settings
  const warningDays = await expiryWarningDaysFor(gym.id);
  // End dates are midnight IST of the last valid day, so compare days, not clock times.
  const today = istStartOfDay(now);
  const warningDate = addDays(today, warningDays);

  const where = {
    gymId: gym.id,
    // Members who have already renewed past the window are not expiring.
    member: { isArchived: false, memberships: { none: { endDate: { gt: warningDate } } } },
    endDate: {
      gte: today,
      lte: warningDate,
    },
  };

  const [totalCount, memberships] = await Promise.all([
    prisma.membership.count({ where }),
    prisma.membership.findMany({
      where,
      skip,
      take: pageSize,
      orderBy: { endDate: "asc" },
      select: {
        id: true,
        memberId: true,
        startDate: true,
        endDate: true,
        fee: true,
        admissionFee: true,
        discount: true,
        member: {
          select: { id: true, fullName: true, memberId: true, phoneNumber: true },
        },
        plan: {
          select: { name: true, fee: true },
        },
        allocations: {
          where: { payment: { isReversed: false } },
          select: { amount: true },
        },
      },
    }),
  ]);

  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-3xl font-bold tracking-tight">Expiring Memberships</h1>
        <div className="flex items-center gap-4">
          <span className="text-sm text-muted-foreground">Total {totalCount} expiring</span>
          <div className="flex items-center text-amber-400 bg-amber-500/10 border border-amber-500/20 px-3 py-1 rounded-md text-sm font-medium">
            <AlertTriangle className="w-4 h-4 mr-2" />
            Expiring within {warningDays} days
          </div>
        </div>
      </div>

      <div className="rounded-md border bg-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="text-xs text-muted-foreground uppercase bg-muted/50 border-b">
              <tr>
                <th className="px-4 py-3 font-medium">Member</th>
                <th className="px-4 py-3 font-medium">Plan</th>
                <th className="px-4 py-3 font-medium">Dates</th>
                <th className="px-4 py-3 font-medium">Days Left</th>
                <th className="px-4 py-3 font-medium">Payment Status</th>
                <th className="px-4 py-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {memberships.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">
                    No memberships are expiring soon.
                  </td>
                </tr>
              ) : (
                memberships.map((m) => {
                  const daysRemaining = istDayDiff(now, m.endDate);
                  const totalDue = m.fee + (m.admissionFee || 0) - (m.discount || 0);
                  const totalPaid = m.allocations.reduce((sum, a) => sum + a.amount, 0);
                  const balance = totalDue - totalPaid;
                  
                  let paymentStatus = "Unpaid";
                  let statusColor = "text-rose-400 bg-rose-500/15";
                  if (balance <= 0) {
                    paymentStatus = "Fully Paid";
                    statusColor = "text-emerald-400 bg-emerald-500/15";
                  } else if (totalPaid > 0) {
                    paymentStatus = "Partially Paid";
                    statusColor = "text-amber-400 bg-amber-500/15";
                  }

                  return (
                    <tr key={m.id} className="hover:bg-muted/50 transition-colors">
                      <td className="px-4 py-3">
                        <div className="font-medium text-foreground">{m.member.fullName}</div>
                        <div className="text-xs text-muted-foreground">{m.member.memberId} &bull; <span className="tabular-nums">{formatMemberPhone(m.member.phoneNumber, isMasked)}</span></div>
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">
                        {m.plan?.name || "Custom"}
                      </td>
                      <td className="px-4 py-3 text-muted-foreground text-xs">
                        {formatIst(m.startDate, 'MMM d, yyyy')} - <br/>
                        <span className="font-medium text-foreground">{formatIst(m.endDate, 'MMM d, yyyy')}</span>
                      </td>
                      <td className="px-4 py-3">
                        <span className="inline-flex items-center px-2 py-1 rounded-full text-xs font-medium bg-amber-500/15 text-amber-400">
                          {daysRemaining} {daysRemaining === 1 ? 'day' : 'days'}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className={`inline-flex items-center px-2 py-1 rounded-full text-xs font-medium ${statusColor}`}>
                          {paymentStatus}
                        </div>
                        {balance > 0 && (
                          <div className="text-xs font-semibold text-rose-500 mt-1">
                            Due: {formatINR(balance)}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <WhatsAppButton
                            href={isMasked ? null : reminderLink(gym, m, balance > 0 ? balance : (m.plan?.fee ?? m.fee), now, baseUrl)}
                          />
                          <Link prefetch={false} 
                            href={`/members/${m.memberId}`}
                            className="inline-flex items-center justify-center rounded-md text-sm font-medium transition-colors hover:bg-muted h-8 w-8 text-muted-foreground"
                            title="View Member"
                          >
                            <Eye className="h-4 w-4" />
                          </Link>
                          <Link prefetch={false} 
                            href={`/memberships/renew?memberId=${m.memberId}`}
                            className="inline-flex items-center justify-center rounded-md text-sm font-medium transition-colors bg-brand-500 text-white hover:bg-brand-600 h-8 px-3"
                            title="Renew Membership"
                          >
                            <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
                            Renew
                          </Link>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <div className="p-4 border-t border-border flex items-center justify-between text-xs text-zinc-500">
          <div>
            Showing {memberships.length > 0 ? skip + 1 : 0}–{Math.min(skip + memberships.length, totalCount)} of {totalCount} memberships
          </div>
          {totalPages > 1 && (
            <div className="flex items-center gap-2">
              <Link prefetch={false}
                href={`/expiring-soon?page=${page - 1}`}
                className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-border text-xs ${page <= 1 ? "pointer-events-none opacity-50" : "hover:bg-muted"}`}
              >
                <ChevronLeft className="h-3.5 w-3.5" /> Previous
              </Link>
              <span className="tabular font-medium text-zinc-400">
                Page {page} of {totalPages}
              </span>
              <Link prefetch={false}
                href={`/expiring-soon?page=${page + 1}`}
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
