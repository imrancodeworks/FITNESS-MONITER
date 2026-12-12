import { pickCurrentMembership } from "@/shared/access";
import { istAddDays, istToday, istTodayKey } from "@/shared/ist-date";
import { requirePageCapability } from "@/backend/auth-guard";
import { getCurrentGym } from "@/backend/gym";
import { expiryWarningDaysFor } from "@/backend/gym-settings";
import { prisma } from "@/backend/prisma";
import { ChevronLeft, ChevronRight, Plus, Search } from "lucide-react";
import Link from "next/link";
import { connection } from "next/server";
import type { Prisma } from "@prisma/client";
import AttendanceButton from "@/frontend/components/AttendanceButton";
import { shouldMaskPhones, formatMemberPhone } from "@/backend/phone-mask";
import { can } from "@/shared/permissions";
import MemberUsageMeter from "@/frontend/components/members/MemberUsageMeter";

export default async function AllMembersPage({ searchParams }: PageProps<"/members">) {
  await connection();
  const ctx = await requirePageCapability("desk.operate");
  const gym = await getCurrentGym();
  const warningDays = await expiryWarningDaysFor(gym.id);
  const sp = await searchParams;
  const page = Math.max(1, parseInt(typeof sp.page === "string" ? sp.page : "1", 10) || 1);
  const requestedTake = parseInt(typeof sp.take === "string" ? sp.take : "25", 10) || 25;
  const pageSize = Math.min(Math.max(1, requestedTake), 100); // Hard limit 100
  const skip = (page - 1) * pageSize;
  const q = (typeof sp.q === "string" ? sp.q : "").trim().slice(0, 100);
  const status: MemberStatusFilter = isStatusFilter(sp.status) ? sp.status : "all";
  const today = istToday();
  // The list's whole state lives in the URL: search, status, page size and page survive
  // pagination, a visit to a member and the way back (browser Back or the profile's Back link).
  const listHref = (overrides: { page?: number } = {}) => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (status !== "all") params.set("status", status);
    if (pageSize !== 25) params.set("take", String(pageSize));
    const target = overrides.page ?? page;
    if (target > 1) params.set("page", String(target));
    const query = params.toString();
    return query ? `/members?${query}` : "/members";
  };
  const backParam = encodeURIComponent(listHref());

  // Masked roles must not be able to probe hidden digits through the search box.
  const isMasked = await shouldMaskPhones(gym.id, ctx);
  const where: Prisma.MemberWhereInput = {
    gymId: gym.id,
    isArchived: false,
    ...(q
      ? {
          OR: [
            { fullName: { contains: q, mode: "insensitive" } },
            { memberId: { contains: q, mode: "insensitive" } },
            ...(isMasked ? [] : [{ phoneNumber: { contains: q } }]),
          ],
        }
      : {}),
    ...statusWhere(status, today, warningDays),
  };

  const [totalCount, members] = await Promise.all([
    prisma.member.count({ where }),
    prisma.member.findMany({
      where,
      skip,
      take: pageSize,
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        memberId: true,
        fullName: true,
        phoneNumber: true,
        createdAt: true,
        memberships: {
          orderBy: { endDate: "desc" },
          take: 12,
          select: {
            id: true,
            startDate: true,
            endDate: true,
            fee: true,
            admissionFee: true,
            discount: true,
            plan: { select: { name: true } },
            allocations: {
              where: { payment: { isReversed: false } },
              select: { amount: true },
            },
          },
        },
        attendances: {
          where: { date: istTodayKey(), verifiedStatus: "ALLOWED" },
          orderBy: { checkIn: "desc" },
          take: 1,
          select: {
            id: true,
            checkIn: true,
            checkOut: true,
          },
        },
      },
    }),
  ]);

  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));

  return (
    <div className="space-y-6">
      <div className="flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-center">
        <div className="space-y-2"><h1 className="text-3xl font-bold tracking-tight">All Members</h1><MemberUsageMeter gymId={gym.id} showUpgradeHint /></div>
        <div className="flex flex-wrap gap-2">
          {can(ctx, "finance.view") && <><Link prefetch={false} href="/members/import" className="inline-flex h-10 items-center justify-center rounded-md border border-border px-4 text-sm font-medium">Import members</Link>{/* Plain <a>, never <Link>: prefetching this route would run a full export and write an audit row on every visit. */}<a href="/api/export/members" download className="inline-flex h-10 items-center justify-center rounded-md border border-border px-4 text-sm font-medium">Export CSV</a></>}
          <Link prefetch={false} href="/members/new" className="inline-flex h-10 items-center justify-center rounded-md bg-brand-500 px-4 text-sm font-medium text-white transition-colors hover:bg-brand-600"><Plus className="mr-2 h-4 w-4" />Add New Member</Link>
        </div>
      </div>

      <div className="rounded-xl border border-border bg-card">
        <div className="p-4 border-b border-border flex items-center justify-between gap-4">
          <form method="get" role="search" aria-label="Filter members" className="flex flex-1 flex-wrap items-center gap-2">
            <div className="relative min-w-48 flex-1 max-w-sm">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-zinc-500" aria-hidden="true" />
              <input
                type="text"
                name="q"
                aria-label="Search members"
                defaultValue={q}
                placeholder="Search members..."
                className="w-full bg-background border border-border rounded-md h-9 pl-9 pr-4 text-sm focus:outline-none focus:ring-1 focus:ring-brand-500"
              />
            </div>
            <select name="status" aria-label="Membership status" defaultValue={status} className="h-9 rounded-md border border-border bg-background px-2 text-sm">
              {MEMBER_STATUS_FILTERS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
            {pageSize !== 25 && <input type="hidden" name="take" value={pageSize} />}
            <button type="submit" className="h-9 rounded-md border border-border px-3 text-sm font-medium hover:bg-muted">Apply</button>
          </form>
          {(q || status !== "all") && <Link prefetch={false} href={pageSize !== 25 ? `/members?take=${pageSize}` : "/members"} className="inline-flex h-9 shrink-0 items-center rounded-md border border-border px-3 text-xs text-zinc-400 hover:bg-muted" aria-label="Clear filters">Clear</Link>}
          <div className="text-sm text-muted-foreground">
            Total {totalCount} members
          </div>
        </div>
        <div className="w-full min-w-0 max-w-full overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm text-left">
            <thead className="text-xs uppercase bg-zinc-50/50 dark:bg-zinc-900/50 text-zinc-500 border-b border-border">
              <tr>
                <th className="px-4 py-3 font-medium">Member ID</th>
                <th className="px-4 py-3 font-medium">Name</th>
                <th className="px-4 py-3 font-medium">Phone</th>
                <th className="px-4 py-3 font-medium">Plan</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Payment</th>
                <th className="px-4 py-3 font-medium">Attendance</th>
                <th className="px-4 py-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {members.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-zinc-500">
                    No members found.
                  </td>
                </tr>
              ) : members.map((member) => {
                const currentMembership = pickCurrentMembership(member.memberships);
                let status = "No Plan";
                let paymentStatus = "-";
                let statusColor = "bg-zinc-100 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-300";
                let paymentColor = "bg-zinc-100 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-300";

                if (currentMembership) {
                  // Calendar days in IST: a plan ending today is still active today.
                  const now = today;
                  // The end date is the last paid day, so the plan is still active throughout it.
                  if (currentMembership.endDate < istToday(now)) {
                    status = "Expired";
                    statusColor = "bg-zinc-100 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-300";
                  } else if (currentMembership.startDate > now) {
                    status = "Upcoming";
                    statusColor = "bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-400";
                  } else {
                    status = "Active";
                    statusColor = "bg-brand-100 text-brand-800 dark:bg-brand-900/30 dark:text-brand-400";
                  }

                  const totalPaid = currentMembership.allocations.reduce((sum, a) => sum + a.amount, 0);
                  const totalDue = currentMembership.fee + (currentMembership.admissionFee || 0) - (currentMembership.discount || 0);
                  const balance = totalDue - totalPaid;

                  if (balance <= 0) {
                    paymentStatus = "Paid";
                    paymentColor = "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-400";
                  } else if (totalPaid > 0) {
                    paymentStatus = "Partially Paid";
                    paymentColor = "bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400";
                  } else {
                    paymentStatus = "Unpaid";
                    paymentColor = "bg-rose-100 text-rose-800 dark:bg-rose-900/30 dark:text-rose-400";
                  }
                }

                return (
                  <tr key={member.id} className="hover:bg-zinc-50/50 dark:hover:bg-zinc-900/50 transition-colors">
                    <td className="px-4 py-3 font-medium">{member.memberId}</td>
                    <td className="px-4 py-3">{member.fullName}</td>
                    <td className="px-4 py-3 tabular-nums">{formatMemberPhone(member.phoneNumber, isMasked)}</td>
                    <td className="px-4 py-3">{currentMembership?.plan?.name || "None"}</td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium ${statusColor}`}>
                        {status}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium ${paymentColor}`}>
                        {paymentStatus}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <AttendanceButton 
                        memberId={member.id} 
                        activeAttendance={member.attendances.find(a => !a.checkOut) || null}
                        lastAttendance={member.attendances[0] || null}
                      />
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Link prefetch={false} 
                        href={`/members/${member.id}?back=${backParam}`}
                        className="text-brand-500 hover:text-brand-600 font-medium text-sm"
                      >
                        View Details
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="p-4 border-t border-border flex items-center justify-between text-xs text-zinc-500">
          <div>
            Showing {members.length > 0 ? skip + 1 : 0}–{Math.min(skip + members.length, totalCount)} of {totalCount} members
          </div>
          {totalPages > 1 && (
            <div className="flex items-center gap-2">
              <Link prefetch={false}
                href={listHref({ page: Math.max(1, page - 1) })}
                aria-disabled={page <= 1}
                className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-border text-xs ${page <= 1 ? "pointer-events-none opacity-50" : "hover:bg-muted"}`}
              >
                <ChevronLeft className="h-3.5 w-3.5" /> Previous
              </Link>
              <span className="tabular font-medium text-zinc-400">
                Page {page} of {totalPages}
              </span>
              <Link prefetch={false}
                href={listHref({ page: Math.min(totalPages, page + 1) })}
                aria-disabled={page >= totalPages}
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

const MEMBER_STATUS_FILTERS = [
  { value: "all", label: "All statuses" },
  { value: "active", label: "Active" },
  { value: "expiring", label: "Expiring in 7 days" },
  { value: "expired", label: "Expired" },
  { value: "upcoming", label: "Upcoming" },
  { value: "none", label: "No plan" },
] as const;
type MemberStatusFilter = (typeof MEMBER_STATUS_FILTERS)[number]["value"];

function isStatusFilter(value: unknown): value is MemberStatusFilter {
  return typeof value === "string" && MEMBER_STATUS_FILTERS.some((option) => option.value === value);
}

/** Status of a member's memberships on the IST calendar day `today` (end dates are inclusive). */
function statusWhere(status: MemberStatusFilter, today: Date, warningDays: number): Prisma.MemberWhereInput {
  const current = { startDate: { lte: today }, endDate: { gte: today } };
  switch (status) {
    case "active":
      return { memberships: { some: current } };
    case "expiring":
      // Same rule as the dashboard and Expiring Soon: ending within the gym's warning window, not renewed past it.
      return { memberships: { some: { ...current, endDate: { gte: today, lte: istAddDays(today, warningDays) } }, none: { endDate: { gt: istAddDays(today, warningDays) } } } };
    case "expired":
      return { memberships: { some: {}, every: { endDate: { lt: today } } } };
    case "upcoming":
      return { AND: [{ memberships: { some: { startDate: { gt: today } } } }, { memberships: { none: current } }] };
    case "none":
      return { memberships: { none: {} } };
    default:
      return {};
  }
}
