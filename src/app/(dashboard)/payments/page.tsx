import { formatIst } from "@/shared/ist-date";
import { requirePageCapability } from "@/backend/auth-guard";
import { prisma } from "@/backend/prisma";
import Link from "next/link";
import { connection } from "next/server";
import { getCurrentGym } from "@/backend/gym";
import { PAYMENT_MODE_LABELS, formatINR, membershipBalance } from "@/shared/payments";
import { rejectPaymentClaim } from "@/backend/actions/pay-claim";
import { ChevronLeft, ChevronRight } from "lucide-react";

export default async function PaymentsPage({ searchParams }: PageProps<"/payments">) {
  await connection();
  // Role check on the page itself: the layout is not a security boundary.
  await requirePageCapability("desk.operate");
  const gym = await getCurrentGym();
  const sp = await searchParams;
  const page = Math.max(1, parseInt(typeof sp.page === "string" ? sp.page : "1", 10) || 1);
  const requestedTake = parseInt(typeof sp.take === "string" ? sp.take : "50", 10) || 50;
  const pageSize = Math.min(Math.max(1, requestedTake), 100); // Hard maximum 100
  const skip = (page - 1) * pageSize;

  const where = { isReversed: false, gymId: gym.id };

  const [totalCount, payments, claims] = await Promise.all([
    prisma.payment.count({ where }),
    prisma.payment.findMany({
      where,
      skip,
      take: pageSize,
      orderBy: { date: "desc" },
      select: {
        id: true,
        amount: true,
        date: true,
        mode: true,
        isSplitPayment: true,
        referenceNumber: true,
        member: {
          select: { id: true, fullName: true, memberId: true },
        },
        recordedBy: { select: { name: true } },
      },
    }),
    prisma.paymentClaim.findMany({
      where: { gymId: gym.id, status: "PENDING" },
      orderBy: { createdAt: "asc" },
      take: 50,
      select: {
        id: true,
        amount: true,
        utr: true,
        createdAt: true,
        membershipId: true,
        member: { select: { id: true, fullName: true, memberId: true } },
      },
    }),
  ]);

  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));

  // Dues → collect against that membership; renewals → renew first.
  const claimMemberships = claims.length > 0
    ? await prisma.membership.findMany({
        where: { id: { in: claims.map((c) => c.membershipId) }, gymId: gym.id },
        select: {
          id: true,
          fee: true,
          admissionFee: true,
          discount: true,
          allocations: { where: { payment: { isReversed: false } }, select: { amount: true } },
        },
      })
    : [];
  const dueByMembership = new Map(claimMemberships.map((m) => [m.id, membershipBalance(m).balance]));

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      <div className="flex items-center justify-between border-b border-border pb-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Payment History</h1>
          <p className="text-muted-foreground mt-1">A comprehensive log of all payments collected.</p>
        </div>
        <div className="text-sm text-muted-foreground">
          Total {totalCount} payments
        </div>
      </div>

      {claims.length > 0 && (
        <section className="card-surface overflow-hidden border-cyan-500/30">
          <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3">
            <h2 className="text-sm font-semibold text-cyan-300">Member-submitted UPI payments awaiting verification ({claims.length})</h2>
            <span className="text-xs text-slate-500">Match each UTR against your UPI / bank statement</span>
          </div>
          <ul className="divide-y divide-slate-800/70">
            {claims.map((c) => {
              const due = dueByMembership.get(c.membershipId) ?? 0;
              const href = due > 0
                ? `/payments/new?membershipId=${c.membershipId}&claim=${c.id}`
                : `/memberships/renew?memberId=${c.member.id}&claim=${c.id}`;
              return (
                <li key={c.id} className="flex flex-col gap-3 px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <Link prefetch={false} href={`/members/${c.member.id}`} className="font-medium text-slate-100 hover:text-cyan-400">{c.member.fullName}</Link>
                    <span className="ml-2 font-mono text-xs text-slate-500">{c.member.memberId}</span>
                    <p className="text-xs text-slate-400">
                      UTR <span className="font-mono text-slate-200">{c.utr}</span> · {formatINR(c.amount)} · {formatIst(c.createdAt, "dd MMM, hh:mm a")}
                      {due <= 0 && " · renewal"}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <Link prefetch={false} href={href} className="inline-flex h-8 items-center rounded-md bg-emerald-500 px-3 text-xs font-semibold text-slate-950 hover:bg-emerald-400">
                      {due > 0 ? "Verify & record" : "Renew & record"}
                    </Link>
                    <form action={rejectPaymentClaim.bind(null, c.id)}>
                      <button type="submit" className="inline-flex h-8 items-center rounded-md border border-slate-700 px-3 text-xs font-medium text-slate-300 hover:border-rose-500/50 hover:text-rose-300">
                        Reject
                      </button>
                    </form>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <div className="rounded-xl border border-border bg-card overflow-hidden shadow-sm">
        <div className="p-0 overflow-x-auto">
          <table className="w-full text-sm text-left whitespace-nowrap">
            <thead className="bg-muted/50 border-b border-border text-zinc-500 uppercase text-xs tracking-wider font-semibold">
              <tr>
                <th className="px-6 py-4">Date</th>
                <th className="px-6 py-4">Receipt No.</th>
                <th className="px-6 py-4">Member</th>
                <th className="px-6 py-4">Amount</th>
                <th className="px-6 py-4">Method</th>
                <th className="px-6 py-4">Recorded By</th>
                <th className="px-6 py-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {payments.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-6 py-8 text-zinc-500 text-center">No payments recorded in the system.</td>
                </tr>
              ) : payments.map(p => (
                <tr key={p.id} className="hover:bg-muted/30 transition-colors">
                  <td className="px-6 py-4">{formatIst(p.date, 'MMM dd, yyyy')}</td>
                  <td className="px-6 py-4 font-mono text-xs">{p.id.split('-')[0]!.toUpperCase()}</td>
                  <td className="px-6 py-4">
                    <Link prefetch={false} href={`/members/${p.member.id}`} className="font-medium hover:underline">
                      {p.member.fullName}
                    </Link>
                    <div className="text-xs text-muted-foreground">{p.member.memberId}</div>
                  </td>
                  <td className="px-6 py-4 font-semibold text-emerald-400">{formatINR(p.amount)}</td>
                  <td className="px-6 py-4">
                    <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-slate-800 text-slate-300">
                      {p.isSplitPayment ? "Split" : PAYMENT_MODE_LABELS[p.mode]}
                    </span>
                    {p.referenceNumber && <div className="mt-1 font-mono text-[11px] text-slate-500">{p.referenceNumber}</div>}
                  </td>
                  <td className="px-6 py-4 text-muted-foreground">{p.recordedBy?.name || "System"}</td>
                  <td className="px-6 py-4 text-right">
                    <a 
                      href={`/receipts/${p.id}`}
                      className="inline-flex items-center justify-center rounded-md text-xs font-medium border border-border hover:bg-slate-800/70 transition-colors h-8 px-3"
                    >
                      View Receipt
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="p-4 border-t border-border flex items-center justify-between text-xs text-zinc-500">
          <div>
            Showing {payments.length > 0 ? skip + 1 : 0}–{Math.min(skip + payments.length, totalCount)} of {totalCount} payments
          </div>
          {totalPages > 1 && (
            <div className="flex items-center gap-2">
              <Link prefetch={false}
                href={`/payments?page=${page - 1}`}
                className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-border text-xs ${page <= 1 ? "pointer-events-none opacity-50" : "hover:bg-muted"}`}
              >
                <ChevronLeft className="h-3.5 w-3.5" /> Previous
              </Link>
              <span className="tabular font-medium text-zinc-400">
                Page {page} of {totalPages}
              </span>
              <Link prefetch={false}
                href={`/payments?page=${page + 1}`}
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
