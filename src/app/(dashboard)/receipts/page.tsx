import { formatIst } from "@/shared/ist-date";
import { can } from "@/shared/permissions";
import { shouldMaskPhones } from "@/backend/phone-mask";
import { requirePageCapability } from "@/backend/auth-guard";
import Link from "next/link";
import { connection } from "next/server";
import type { Prisma } from "@prisma/client";
import { ReceiptText, Search } from "lucide-react";

import { prisma } from "@/backend/prisma";
import { getCurrentGym } from "@/backend/gym";
import { PAYMENT_MODE_LABELS, formatINR } from "@/shared/payments";
import { receiptNumber } from "@/backend/receipt";
import { cn } from "@/shared/utils";
import WhatsAppButton from "@/frontend/components/WhatsAppButton";
import { receiptMessageText, waMeLink } from "@/shared/messages";
import { ptPackageLabel } from "@/shared/crm";
import { getAppBaseUrl, publicReceiptUrl } from "@/backend/receipt-link";

const PAGE_SIZE = 100;

function shareLink(
  baseUrl: string | null,
  gymName: string,
  p: { id: string; amount: number; member: { fullName: string; phoneNumber: string }; allocations: { membership: { plan: { name: string } | null } }[]; ptPackage: { totalSessions: number; trainer: { name: string } } | null },
): string | null {
  if (!baseUrl) return null;
  let receiptUrl: string;
  try {
    receiptUrl = publicReceiptUrl(baseUrl, p.id);
  } catch {
    return null;
  }
  const text = receiptMessageText({
    memberName: p.member.fullName,
    gymName,
    amount: p.amount,
    planName: p.ptPackage
      ? ptPackageLabel(p.ptPackage.totalSessions, p.ptPackage.trainer.name)
      : (p.allocations[0]?.membership.plan?.name ?? "your membership"),
    receiptUrl,
  });
  return waMeLink(p.member.phoneNumber, text);
}

export default async function ReceiptsPage({ searchParams }: PageProps<"/receipts">) {
  await connection();
  // Role check on the page itself: the layout is not a security boundary.
  const ctx = await requirePageCapability("desk.operate");
  // Revenue / GST totals are manager information (finance.view), not front-desk.
  const showFinance = can(ctx, "finance.view");
  const sp = await searchParams;
  const q = (typeof sp.q === "string" ? sp.q : "").trim();
  const page = Math.max(1, parseInt(typeof sp.page === "string" ? sp.page : "1", 10) || 1);
  const skip = (page - 1) * PAGE_SIZE;
  const gym = await getCurrentGym();
  const isMasked = await shouldMaskPhones(gym.id, ctx);

  const where: Prisma.PaymentWhereInput = { gymId: gym.id };
  if (q) {
    const receiptPrefix = q.toUpperCase().replace(/^RCPT-/, "").toLowerCase();
    where.OR = [
      { member: { fullName: { contains: q, mode: "insensitive" } } },
      { member: { memberId: { contains: q, mode: "insensitive" } } },
      ...(isMasked ? [] : [{ member: { phoneNumber: { contains: q } } }]),
      { referenceNumber: { contains: q, mode: "insensitive" } },
      { id: { startsWith: receiptPrefix } },
    ];
  }

  const [totalCount, payments, totals] = await Promise.all([
    prisma.payment.count({ where }),
    prisma.payment.findMany({
      where,
      orderBy: [{ date: "desc" }, { createdAt: "desc" }],
      skip,
      take: PAGE_SIZE,
      include: {
        member: { select: { fullName: true, memberId: true, phoneNumber: true } },
        allocations: { take: 1, select: { membership: { select: { plan: { select: { name: true } } } } } },
        ptPackage: { select: { totalSessions: true, trainer: { select: { name: true } } } },
      },
    }),
    prisma.payment.aggregate({
      where: { ...where, isReversed: false },
      _sum: { amount: true, cgstAmount: true, sgstAmount: true },
    }),
  ]);

  const baseUrl = await getAppBaseUrl();
  const gstCollected = (totals._sum.cgstAmount ?? 0) + (totals._sum.sgstAmount ?? 0);

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-col gap-4 border-b border-slate-800 pb-5 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Receipts &amp; Tax Invoices</h1>
          <p className="mt-1 text-sm text-slate-400">
            {gym.gstin ? `GST-compliant invoices under GSTIN ${gym.gstin}.` : "Payment receipts (add a GSTIN in settings to issue tax invoices)."}
          </p>
        </div>
        <form className="relative w-full md:w-80" role="search">
          <Search className="pointer-events-none absolute top-3 left-3 h-4 w-4 text-slate-500" aria-hidden="true" />
          <input
            name="q"
            defaultValue={q}
            placeholder="Name, member ID, phone, UTR, RCPT-…"
            aria-label="Search receipts"
            className="h-10 w-full rounded-lg border border-slate-700 bg-slate-950/60 pr-3 pl-9 text-sm text-slate-100 focus:ring-2 focus:ring-cyan-500/40 focus:outline-none"
          />
        </form>
        {q && <Link prefetch={false} href="/receipts" className="inline-flex h-10 shrink-0 items-center rounded-md border border-border px-3 text-xs text-zinc-400 hover:bg-muted" aria-label="Clear search">Clear</Link>}
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        {showFinance && (
          <>
            <div className="card-surface p-4">
              <p className="text-[11px] tracking-wider text-slate-500 uppercase">Collected {q ? "(filtered)" : ""}</p>
              <p className="tabular mt-1 text-xl font-bold text-emerald-400">{formatINR(totals._sum.amount ?? 0)}</p>
            </div>
            <div className="card-surface p-4">
              <p className="text-[11px] tracking-wider text-slate-500 uppercase">GST (CGST + SGST)</p>
              <p className="tabular mt-1 text-xl font-bold text-cyan-400">{formatINR(gstCollected)}</p>
            </div>
          </>
        )}
        <div className="card-surface p-4">
          <p className="text-[11px] tracking-wider text-slate-500 uppercase">Receipts shown</p>
          <p className="tabular mt-1 text-xl font-bold text-slate-100">
            {payments.length}
            {payments.length === PAGE_SIZE && <span className="ml-1 text-xs font-normal text-slate-500">(latest {PAGE_SIZE})</span>}
          </p>
        </div>
      </div>

      <div className="card-surface overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm whitespace-nowrap">
            <thead className="border-b border-slate-800 bg-slate-900/50 text-xs font-semibold tracking-wider text-slate-500 uppercase">
              <tr>
                <th className="px-5 py-3">Receipt</th>
                <th className="px-5 py-3">Date</th>
                <th className="px-5 py-3">Member</th>
                <th className="px-5 py-3">Mode</th>
                <th className="px-5 py-3">UTR / Ref.</th>
                <th className="px-5 py-3 text-right">GST</th>
                <th className="px-5 py-3 text-right">Amount</th>
                <th className="px-5 py-3 text-right" aria-label="Actions" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {payments.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-5 py-12 text-center text-slate-500">
                    <ReceiptText className="mx-auto mb-2 h-8 w-8 text-slate-700" aria-hidden="true" />
                    {q ? "No receipts match your search." : "No receipts yet."}
                  </td>
                </tr>
              ) : (
                payments.map((p) => (
                  <tr key={p.id} className={cn("transition-colors hover:bg-slate-800/30", p.isReversed && "opacity-50")}>
                    <td className="px-5 py-3 font-mono text-xs text-slate-300">
                      {receiptNumber(p.id)}
                      {p.isReversed && <span className="ml-2 rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] text-rose-400">VOID</span>}
                    </td>
                    <td className="px-5 py-3 text-slate-400">{formatIst(p.date, "dd MMM yyyy")}</td>
                    <td className="px-5 py-3">
                      <Link prefetch={false} href={`/members/${p.memberId}`} className="font-medium text-slate-100 hover:text-cyan-400">
                        {p.member.fullName}
                      </Link>
                      <div className="font-mono text-[11px] text-slate-500">{p.member.memberId}</div>
                    </td>
                    <td className="px-5 py-3">
                      <span
                        className={cn(
                          "inline-flex rounded-full px-2 py-0.5 text-xs font-medium",
                          p.isSplitPayment
                            ? "bg-amber-500/15 text-amber-400"
                            : p.mode === "CASH"
                              ? "bg-emerald-500/15 text-emerald-400"
                              : "bg-cyan-500/15 text-cyan-400",
                        )}
                      >
                        {p.isSplitPayment ? "Split" : PAYMENT_MODE_LABELS[p.mode]}
                      </span>
                    </td>
                    <td className="px-5 py-3 font-mono text-xs text-slate-400">{p.referenceNumber ?? "—"}</td>
                    <td className="px-5 py-3 text-right text-slate-400">
                      {p.taxPercent > 0 ? formatINR(p.cgstAmount + p.sgstAmount) : "—"}
                    </td>
                    <td className="px-5 py-3 text-right font-semibold text-slate-100">{formatINR(p.amount)}</td>
                    <td className="px-5 py-3 text-right">
                      <div className="flex items-center justify-end gap-2">
                      {!p.isReversed && <WhatsAppButton href={isMasked ? null : shareLink(baseUrl, gym.name, p)} label="Share" />}
                      <Link prefetch={false}
                        href={`/receipts/${p.id}`}
                        className="inline-flex h-8 items-center rounded-md border border-slate-700 px-3 text-xs font-medium text-slate-300 hover:border-cyan-500/50 hover:text-cyan-300"
                      >
                        View
                      </Link>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        {Math.ceil(totalCount / PAGE_SIZE) > 1 && (
          <div className="flex items-center justify-between border-t border-slate-800 p-4 text-xs text-slate-400">
            <div>
              Showing {payments.length > 0 ? skip + 1 : 0}–{Math.min(skip + payments.length, totalCount)} of {totalCount} receipts
            </div>
            <div className="flex items-center gap-2">
              <Link prefetch={false}
                href={`/receipts?page=${page - 1}${q ? `&q=${encodeURIComponent(q)}` : ""}`}
                className={`inline-flex items-center rounded-md border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:border-slate-600 ${page <= 1 ? "pointer-events-none opacity-50" : ""}`}
              >
                Previous
              </Link>
              <span className="tabular font-medium text-slate-400">
                Page {page} of {Math.ceil(totalCount / PAGE_SIZE)}
              </span>
              <Link prefetch={false}
                href={`/receipts?page=${page + 1}${q ? `&q=${encodeURIComponent(q)}` : ""}`}
                className={`inline-flex items-center rounded-md border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:border-slate-600 ${page >= Math.ceil(totalCount / PAGE_SIZE) ? "pointer-events-none opacity-50" : ""}`}
              >
                Next
              </Link>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
