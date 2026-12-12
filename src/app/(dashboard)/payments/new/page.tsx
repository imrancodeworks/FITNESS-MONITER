import { istTodayKey, formatIst } from "@/shared/ist-date";
import { requirePageCapability } from "@/backend/auth-guard";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { ArrowLeft, Award, CalendarRange, IndianRupee, User } from "lucide-react";

import { prisma } from "@/backend/prisma";
import { getCurrentGym } from "@/backend/gym";
import { formatINR, membershipBalance } from "@/shared/payments";
import DeskPaymentForm from "@/frontend/components/payments/DeskPaymentForm";
import { ptBalance, ptPackageLabel } from "@/shared/crm";

export default async function RecordPaymentPage({ searchParams }: PageProps<"/payments/new">) {
  await connection();
  // Role check on the page itself: the layout is not a security boundary.
  await requirePageCapability("desk.operate");
  const sp = await searchParams;
  const membershipId = typeof sp.membershipId === "string" ? sp.membershipId : undefined;
  const ptPackageId = typeof sp.ptPackageId === "string" ? sp.ptPackageId : undefined;

  if (ptPackageId) return <PtCollectView ptPackageId={ptPackageId} />;

  if (!membershipId) {
    return (
      <div className="card-surface mx-auto max-w-xl p-8 text-center">
        <IndianRupee className="mx-auto mb-4 h-10 w-10 text-cyan-400" aria-hidden="true" />
        <h2 className="mb-2 text-xl font-bold">No membership selected</h2>
        <p className="mb-6 text-sm text-slate-400">Pick a member with pending dues to collect a payment.</p>
        <Link prefetch={false} href="/unpaid" className="font-medium text-cyan-400 hover:underline">
          Go to Unpaid Members →
        </Link>
      </div>
    );
  }

  const gym = await getCurrentGym();
  const membership = await prisma.membership.findFirst({
    where: { id: membershipId, gymId: gym.id },
    include: {
      member: true,
      plan: true,
      allocations: { where: { payment: { isReversed: false } } },
    },
  });

  if (!membership) notFound();

  const claimId = typeof sp.claim === "string" ? sp.claim : undefined;
  const claim = claimId
    ? await prisma.paymentClaim.findFirst({
        where: { id: claimId, gymId: gym.id, membershipId: membership.id, status: "PENDING" },
        select: { id: true, amount: true, utr: true },
      })
    : null;

  const { totalDue, totalPaid, balance } = membershipBalance(membership);
  const today = istTodayKey();

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-col gap-3 border-b border-slate-800 pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <Link prefetch={false}
            href={`/members/${membership.memberId}`}
            className="mb-2 inline-flex items-center gap-1 text-xs font-medium text-slate-400 hover:text-cyan-400"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> Back to profile
          </Link>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Collect Fee</h1>
          <p className="mt-1 text-sm text-slate-400">Cash, UPI QR, card or split — receipt is generated instantly.</p>
        </div>
      </div>

      {/* Member summary */}
      <div className="card-surface grid gap-4 p-5 sm:grid-cols-[1fr_auto] sm:items-center [&>*]:min-w-0">
        <div className="flex items-center gap-4">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-cyan-500/10 text-cyan-400 ring-1 ring-cyan-500/30">
            <User className="h-6 w-6" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2 className="truncate text-lg font-semibold">
              {membership.member.fullName}{" "}
              <span className="font-mono text-sm font-normal text-slate-500">{membership.member.memberId}</span>
            </h2>
            <p className="flex flex-wrap items-center gap-x-2 text-sm text-slate-400">
              <span>{membership.plan?.name ?? "Custom Plan"}</span>
              <span className="inline-flex items-center gap-1">
                <CalendarRange className="h-3.5 w-3.5" aria-hidden="true" />
                {formatIst(membership.startDate, "dd MMM yyyy")} – {formatIst(membership.endDate, "dd MMM yyyy")}
              </span>
            </p>
          </div>
        </div>
        <dl className="grid grid-cols-3 gap-4 text-right sm:gap-8">
          <div>
            <dt className="text-[11px] tracking-wider text-slate-500 uppercase">Total due</dt>
            <dd className="tabular font-semibold">{formatINR(totalDue)}</dd>
          </div>
          <div>
            <dt className="text-[11px] tracking-wider text-slate-500 uppercase">Paid</dt>
            <dd className="tabular font-semibold text-emerald-400">{formatINR(totalPaid)}</dd>
          </div>
          <div>
            <dt className="text-[11px] tracking-wider text-slate-500 uppercase">Balance</dt>
            <dd className={balance > 0 ? "tabular font-bold text-amber-400" : "tabular font-bold text-emerald-400"}>
              {formatINR(Math.max(balance, 0))}
            </dd>
          </div>
        </dl>
      </div>

      {claim && (
        <div className="rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-4 py-3 text-sm text-cyan-200">
          Verifying member-submitted UTR <span className="font-mono font-semibold">{claim.utr}</span> for{" "}
          {formatINR(claim.amount)}. Confirm it appears in your UPI/bank statement before saving.
        </div>
      )}

      {balance <= 0 ? (
        <div className="card-surface p-8 text-center">
          <p className="font-semibold text-emerald-400">This membership is fully paid.</p>
          <Link prefetch={false} href={`/members/${membership.memberId}`} className="mt-3 inline-block text-sm text-cyan-400 hover:underline">
            Back to member profile
          </Link>
        </div>
      ) : (
        <DeskPaymentForm
          target={{ kind: "MEMBERSHIP", id: membership.id }}
          memberProfileId={membership.memberId}
          memberCode={membership.member.memberId}
          memberName={membership.member.fullName}
          balance={balance}
          today={today}
          gym={{
            name: gym.name,
            upiId: gym.upiId,
            upiMerchantName: gym.upiMerchantName,
            gstRegistered: Boolean(gym.gstin),
          }}
          prefill={claim ? { amount: claim.amount, reference: claim.utr, claimId: claim.id } : undefined}
        />
      )}
    </div>
  );
}

/** Collect a personal-training package fee (same desk flow, GST receipt and WhatsApp receipt). */
async function PtCollectView({ ptPackageId }: { ptPackageId: string }) {
  const gym = await getCurrentGym();
  const pkg = await prisma.personalTrainingSession.findFirst({
    where: { id: ptPackageId, gymId: gym.id },
    include: {
      member: { select: { id: true, fullName: true, memberId: true } },
      trainer: { select: { name: true } },
      payments: { where: { isReversed: false }, select: { amount: true } },
    },
  });
  if (!pkg) notFound();

  const { paid, balance } = ptBalance(pkg.packageFee, pkg.payments);
  const today = istTodayKey();

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="border-b border-slate-800 pb-5">
        <Link prefetch={false} href="/trainers" className="mb-2 inline-flex items-center gap-1 text-xs font-medium text-slate-400 hover:text-cyan-400">
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> Back to Trainers &amp; PT
        </Link>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Collect PT Fee</h1>
        <p className="mt-1 text-sm text-slate-400">Personal-training package · GST receipt is generated instantly.</p>
      </div>

      <div className="card-surface grid gap-4 p-5 sm:grid-cols-[1fr_auto] sm:items-center [&>*]:min-w-0">
        <div className="flex items-center gap-4">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-violet-500/10 text-violet-300 ring-1 ring-violet-500/30">
            <Award className="h-6 w-6" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2 className="truncate text-lg font-semibold">
              {pkg.member.fullName} <span className="font-mono text-sm font-normal text-slate-500">{pkg.member.memberId}</span>
            </h2>
            <p className="flex flex-wrap items-center gap-x-2 text-sm text-slate-400">
              <span>{ptPackageLabel(pkg.totalSessions, pkg.trainer.name)}</span>
              <span className="inline-flex items-center gap-1">
                <CalendarRange className="h-3.5 w-3.5" aria-hidden="true" />
                {formatIst(pkg.startDate, "dd MMM yyyy")} – {formatIst(pkg.endDate, "dd MMM yyyy")}
              </span>
            </p>
          </div>
        </div>
        <dl className="grid grid-cols-3 gap-4 text-right sm:gap-8">
          <div>
            <dt className="text-[11px] tracking-wider text-slate-500 uppercase">Package fee</dt>
            <dd className="tabular font-semibold">{formatINR(pkg.packageFee)}</dd>
          </div>
          <div>
            <dt className="text-[11px] tracking-wider text-slate-500 uppercase">Paid</dt>
            <dd className="tabular font-semibold text-emerald-400">{formatINR(paid)}</dd>
          </div>
          <div>
            <dt className="text-[11px] tracking-wider text-slate-500 uppercase">Balance</dt>
            <dd className={balance > 0 ? "tabular font-bold text-amber-400" : "tabular font-bold text-emerald-400"}>
              {formatINR(Math.max(balance, 0))}
            </dd>
          </div>
        </dl>
      </div>

      {pkg.status === "CANCELLED" ? (
        <div className="card-surface p-8 text-center text-rose-300">This PT package was cancelled.</div>
      ) : balance <= 0 ? (
        <div className="card-surface p-8 text-center">
          <p className="font-semibold text-emerald-400">This PT package is fully paid.</p>
          <Link prefetch={false} href="/trainers" className="mt-3 inline-block text-sm text-cyan-400 hover:underline">
            Back to Trainers &amp; PT
          </Link>
        </div>
      ) : (
        <DeskPaymentForm
          target={{ kind: "PT", id: pkg.id }}
          memberProfileId={pkg.member.id}
          memberCode={pkg.member.memberId}
          memberName={pkg.member.fullName}
          balance={balance}
          today={today}
          gym={{
            name: gym.name,
            upiId: gym.upiId,
            upiMerchantName: gym.upiMerchantName,
            gstRegistered: Boolean(gym.gstin),
          }}
        />
      )}
    </div>
  );
}
