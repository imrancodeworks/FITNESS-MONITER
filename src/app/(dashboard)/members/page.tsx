import { istTodayKey } from "@/lib/ist-date";
import { requirePageCapability } from "@/lib/auth-guard";
import { getCurrentGym } from "@/lib/gym";
import { prisma } from "@/lib/prisma";
import { ChevronLeft, ChevronRight, Plus, Search } from "lucide-react";
import Link from "next/link";
import { connection } from "next/server";
import type { Prisma } from "@prisma/client";
import AttendanceButton from "@/components/AttendanceButton";
import { shouldMaskPhones, formatMemberPhone } from "@/lib/phone-mask";
import { can } from "@/lib/permissions";
import MemberUsageMeter from "@/components/members/MemberUsageMeter";

export default async function AllMembersPage({ searchParams }: PageProps<"/members">) {
  await connection();
  const ctx = await requirePageCapability("desk.operate");
  const gym = await getCurrentGym();
  const sp = await searchParams;
  const page = Math.max(1, parseInt(typeof sp.page === "string" ? sp.page : "1", 10) || 1);
  const requestedTake = parseInt(typeof sp.take === "string" ? sp.take : "25", 10) || 25;
  const pageSize = Math.min(Math.max(1, requestedTake), 100); // Hard limit 100
  const skip = (page - 1) * pageSize;
  const q = (typeof sp.q === "string" ? sp.q : "").trim();

  // Masked roles must not be able to probe hidden digits through the search box.
  const isMasked = await shouldMaskPhones(gym.id, ctx.role);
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
          orderBy: { startDate: "desc" },
          take: 1,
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
          {can(ctx.role, "finance.view") && <><Link href="/members/import" className="inline-flex h-10 items-center justify-center rounded-md border border-border px-4 text-sm font-medium">Import members</Link><Link href="/api/export/members" className="inline-flex h-10 items-center justify-center rounded-md border border-border px-4 text-sm font-medium">Export CSV</Link></>}
          <Link href="/members/new" className="inline-flex h-10 items-center justify-center rounded-md bg-brand-500 px-4 text-sm font-medium text-white transition-colors hover:bg-brand-600"><Plus className="mr-2 h-4 w-4" />Add New Member</Link>
        </div>
      </div>

      <div className="rounded-xl border border-border bg-card">
        <div className="p-4 border-b border-border flex items-center justify-between gap-4">
          <form method="get" className="relative flex-1 max-w-sm">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-zinc-500" />
            <input 
              type="text"
              name="q"
              defaultValue={q}
              placeholder="Search members..."
              className="w-full bg-background border border-border rounded-md h-9 pl-9 pr-4 text-sm focus:outline-none focus:ring-1 focus:ring-brand-500"
            />
          </form>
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
                const currentMembership = member.memberships[0];
                let status = "No Plan";
                let paymentStatus = "-";
                let statusColor = "bg-zinc-100 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-300";
                let paymentColor = "bg-zinc-100 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-300";

                if (currentMembership) {
                  const now = new Date();
                  if (currentMembership.endDate < now) {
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
                      <Link 
                        href={`/members/${member.id}`}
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
              <Link
                href={`/members?page=${page - 1}${q ? `&q=${encodeURIComponent(q)}` : ""}`}
                className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-border text-xs ${page <= 1 ? "pointer-events-none opacity-50" : "hover:bg-muted"}`}
              >
                <ChevronLeft className="h-3.5 w-3.5" /> Previous
              </Link>
              <span className="tabular font-medium text-zinc-400">
                Page {page} of {totalPages}
              </span>
              <Link
                href={`/members?page=${page + 1}${q ? `&q=${encodeURIComponent(q)}` : ""}`}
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
