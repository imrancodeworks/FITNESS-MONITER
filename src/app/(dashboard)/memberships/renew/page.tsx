import { formatIst } from "@/shared/ist-date";
import { requirePageCapability } from "@/backend/auth-guard";
import { getCurrentGym } from "@/backend/gym";
import { getGymSetting } from "@/backend/gym-settings";
import { prisma } from "@/backend/prisma";
import { notFound } from "next/navigation";
import Link from "next/link";
import { Calendar } from "lucide-react";
import { connection } from "next/server";
import RenewMembershipForm from "@/frontend/components/RenewMembershipForm";

export default async function RenewMembershipPage({ searchParams }: { searchParams: Promise<{ memberId?: string; claim?: string }> }) {
  await connection();
  // Role check on the page itself: the layout is not a security boundary.
  await requirePageCapability("desk.operate");
  const sp = await searchParams;
  const memberId = sp.memberId;

  if (!memberId) {
    return (
      <div className="max-w-2xl mx-auto p-6 text-center border rounded-xl bg-card">
        <h2 className="text-xl font-bold mb-4">No Member Selected</h2>
        <p className="mb-6 text-zinc-500">Please select a member to renew their membership.</p>
        <Link prefetch={false} href="/members" className="text-brand-500 hover:underline">Go to All Members</Link>
      </div>
    );
  }

  const gym = await getCurrentGym();
  const member = await prisma.member.findFirst({
    where: { id: memberId, gymId: gym.id },
    include: {
      memberships: {
        orderBy: { endDate: 'desc' },
        take: 1,
        include: { plan: true }
      }
    }
  });

  if (!member) {
    notFound();
  }

  const plans = await prisma.membershipPlan.findMany({
    where: { gymId: gym.id, isActive: true },
    orderBy: { order: 'asc' }
  });

  const currentMembership = member.memberships[0];
  // "Renew & record" from a member's tap-to-pay UPI claim: prefill the amount, carry the claim.
  const claim = typeof sp.claim === "string" && /^[0-9a-f-]{36}$/i.test(sp.claim)
    ? await prisma.paymentClaim.findFirst({ where: { id: sp.claim, gymId: gym.id, memberId: member.id, status: "PENDING" }, select: { id: true, utr: true, amount: true } })
    : null;

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      <div className="border-b border-border pb-4">
        <h1 className="text-3xl font-bold tracking-tight">Renew Membership</h1>
      </div>

      <div className="rounded-xl border border-border bg-card p-6">
        <div className="mb-6 flex items-center justify-between p-4 bg-zinc-50/50 dark:bg-zinc-900/50 rounded-lg border border-border">
          <div>
            <h3 className="font-medium text-lg mb-1">{member.fullName}</h3>
            <p className="text-sm text-zinc-500">{member.memberId}</p>
          </div>
          {currentMembership && (
            <div className="text-right">
              <p className="text-xs text-zinc-500 flex items-center justify-end gap-1"><Calendar className="h-3 w-3"/> Current Expiry</p>
              <p className="font-medium">{formatIst(currentMembership.endDate, 'dd MMM yyyy')}</p>
            </div>
          )}
        </div>

        {claim && (
          <p role="note" className="mb-4 rounded-lg border border-cyan-500/30 bg-cyan-500/10 p-3 text-sm text-cyan-200">
            Renewing with the member&apos;s UPI payment, UTR <span className="font-mono font-semibold">{claim.utr}</span>. Confirm it appears in your UPI/bank statement before saving.
          </p>
        )}
        <RenewMembershipForm member={member} plans={plans} claim={claim ?? undefined} carryOver={(await getGymSetting(gym.id, "carryOverUnusedDays")) === "true"} />
      </div>
    </div>
  );
}
