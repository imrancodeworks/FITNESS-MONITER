import { formatIst, istStartOfDay } from "@/shared/ist-date";
import { connection } from "next/server";
import { BadgeCheck, CalendarDays, ShieldCheck, XCircle } from "lucide-react";
import { resolvePayTarget } from "@/backend/pay";
import { verifyPayToken } from "@/backend/receipt-link";
import { buildUpiUri, formatINR } from "@/shared/payments";
import PayActions from "@/frontend/components/public/PayActions";

function Invalid({ title, body }: { title: string; body: string }) {
  return (
    <div className="card-surface mt-10 p-8 text-center">
      <XCircle className="mx-auto mb-4 h-12 w-12 text-rose-400" aria-hidden="true" />
      <h1 className="text-xl font-bold text-white">{title}</h1>
      <p className="mt-2 text-sm text-slate-400">{body}</p>
    </div>
  );
}

export default async function TapToPayPage({ params }: PageProps<"/p/[token]">) {
  await connection();
  const { token } = await params;

  let membershipId: string | null = null;
  try {
    membershipId = verifyPayToken(decodeURIComponent(token));
  } catch {
    return <Invalid title="Payments unavailable" body="Online payment links are not configured. Please pay at the front desk." />;
  }
  if (!membershipId) return <Invalid title="Invalid link" body="This payment link is not valid. Please ask the front desk for a new one." />;

  const target = await resolvePayTarget(membershipId);
  if (!target) return <Invalid title="Link expired" body="This payment link is no longer valid. Please contact the front desk." />;

  const { gym, member, membership } = target;
  const firstName = member.fullName.split(/\s+/)[0] ?? member.fullName;
  const expired = membership.endDate < istStartOfDay(new Date());

  if (target.kind === "SETTLED") {
    return (
      <div className="card-surface mt-10 p-8 text-center">
        <BadgeCheck className="mx-auto mb-4 h-14 w-14 text-emerald-400" aria-hidden="true" />
        <h1 className="text-xl font-bold text-white">You&apos;re all set, {firstName}!</h1>
        <p className="mt-2 text-sm text-slate-400">
          Nothing is due right now. Your {membership.planName} membership at {gym.name} runs until{" "}
          {formatIst(membership.endDate, "dd MMM yyyy")}.
        </p>
      </div>
    );
  }

  const upiUri = gym.upiId
    ? buildUpiUri({
        upiId: gym.upiId,
        payeeName: gym.upiMerchantName || gym.name,
        amount: target.amount,
        note: `${target.kind === "DUE" ? "Fee" : "Renewal"}_${member.memberCode}`,
      })
    : null;

  return (
    <div className="space-y-5">
      {/* Bill preview */}
      <div className="card-surface overflow-hidden">
        <div className="h-1.5 bg-gradient-to-r from-cyan-500 to-emerald-500" />
        <div className="p-6">
          <p className="text-xs font-semibold tracking-[0.2em] text-cyan-400 uppercase">
            {target.kind === "DUE" ? "Payment due" : "Membership renewal"}
          </p>
          <h1 className="mt-1 text-xl font-bold text-white">{gym.name}</h1>
          <dl className="mt-5 space-y-3 text-sm">
            <div className="flex justify-between gap-4">
              <dt className="text-slate-400">Member</dt>
              <dd className="text-right font-medium text-slate-100">
                {member.fullName} <span className="font-mono text-xs text-slate-500">{member.memberCode}</span>
              </dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-slate-400">Plan</dt>
              <dd className="font-medium text-slate-100">{membership.planName}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="flex items-center gap-1.5 text-slate-400">
                <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" /> {expired ? "Expired on" : "Expires on"}
              </dt>
              <dd className={expired ? "font-medium text-rose-400" : "font-medium text-slate-100"}>
                {formatIst(membership.endDate, "dd MMM yyyy")}
              </dd>
            </div>
          </dl>
          <div className="mt-5 flex items-end justify-between border-t border-slate-800 pt-4">
            <span className="text-sm text-slate-400">{target.kind === "DUE" ? "Amount due" : "Renewal amount"}</span>
            <span className="tabular text-3xl font-extrabold text-white">{formatINR(target.amount)}</span>
          </div>
        </div>
      </div>

      {upiUri ? (
        <PayActions
          token={token}
          upiUri={upiUri}
          upiId={gym.upiId}
          payeeName={gym.upiMerchantName || gym.name}
          amountLabel={formatINR(target.amount)}
        />
      ) : (
        <div className="card-surface p-6 text-center text-sm text-amber-300">
          Online UPI payment isn&apos;t set up for {gym.name} yet. Please pay at the front desk.
        </div>
      )}

      <p className="flex items-center justify-center gap-1.5 text-center text-xs text-slate-500">
        <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" /> Payment goes directly to {gym.name}&apos;s UPI account.
      </p>
    </div>
  );
}
