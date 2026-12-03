import { formatIst } from "@/lib/ist-date";
import { requirePageCapability } from "@/lib/auth-guard";
import { prisma } from "@/lib/prisma";
import Link from "next/link";
import { CompletionBanner } from "@/components/ui/Confirm";
import { notFound } from "next/navigation";
import { User, Calendar, CreditCard, Clock, CheckCircle2, AlertCircle, Fingerprint, ShieldAlert } from "lucide-react";
import { VERIFIED_STATUS_LABELS, evaluateAccess } from "@/lib/access";
import MemberAccessForm from "@/components/attendance/MemberAccessForm";
import WhatsAppButton from "@/components/WhatsAppButton";
import { waMeLink } from "@/lib/messages";
import { signMemberLink } from "@/lib/member-auth";
import { getAppBaseUrl } from "@/lib/receipt-link";
import { ptBalance, ptPackageLabel } from "@/lib/crm";
import { formatINR as formatRupees } from "@/lib/payments";
import RecordPaymentForm from "@/components/RecordPaymentForm";
import { getCurrentGym } from "@/lib/gym";
import { PAYMENT_MODE_LABELS, formatINR, membershipBalance } from "@/lib/payments";
import { shouldMaskPhones, formatMemberPhone } from "@/lib/phone-mask";
import { can } from "@/lib/permissions";
import FreezeMembershipCard from "@/components/FreezeMembershipCard";
import { calculateBmi } from "@/lib/diet-engine";
import { isFeatureEnabled } from "@/lib/feature-flags";
import OnboardingChecklist from "@/components/member/OnboardingChecklist";
import DietPlanBuilder from "@/components/member/DietPlanBuilder";
import { updateMemberMetrics } from "@/app/actions/task5";
import AmenityCreditsPanel from "@/components/member/AmenityCreditsPanel";
import { slotAccessOptions } from "@/lib/slot-access";

const DONE_MESSAGES: Record<string, string> = { created: "Member registered successfully.", updated: "Member details saved.", renewed: "Membership renewed successfully." };

export default async function MemberProfilePage({ params, searchParams }: PageProps<"/members/[id]">) {
  const done = (await searchParams).done;
  const ctx = await requirePageCapability("desk.operate");
  const memberId = (await params).id;
  const gym = await getCurrentGym();
  const [isMasked, dietEnabled, onboardingEnabled, amenityEnabled] = await Promise.all([
    shouldMaskPhones(gym.id, ctx.role), isFeatureEnabled(gym.id, "diet_plans"),
    isFeatureEnabled(gym.id, "beginner_onboarding"), isFeatureEnabled(gym.id, "amenity_credits"),
  ]);

  const member = await prisma.member.findFirst({
    where: { id: memberId, gymId: gym.id },
    include: {
      memberships: {
        orderBy: { startDate: 'desc' },
        include: {
          plan: true,
          freezes: {
            orderBy: { createdAt: 'desc' },
          },
          allocations: {
            where: { payment: { isReversed: false } },
            include: { payment: true }
          }
        }
      },
      payments: {
        orderBy: { date: 'desc' },
        include: { recordedBy: true }
      }
    }
  });

  if (!member) {
    notFound();
  }

  const access = evaluateAccess(member, new Date(), await slotAccessOptions(gym.id));
  // Roaming applies only to gyms that belong to a chain with other branches.
  const chain = gym.organizationId
    ? await prisma.organization.findUnique({
        where: { id: gym.organizationId },
        select: { name: true, _count: { select: { gyms: true } } },
      })
    : null;
  const chainName = chain && chain._count.gyms > 1 ? chain.name : null;
  const lastGate = await prisma.attendance.findFirst({
    where: { memberId: member.id, gymId: gym.id },
    orderBy: { checkIn: "desc" },
    select: { checkIn: true, verifiedStatus: true, checkInType: true },
  });
  const [dietPlan, milestones, amenityBalances] = await Promise.all([
    dietEnabled ? prisma.dietPlan.findFirst({ where: { gymId: gym.id, memberId: member.id, isActive: true }, orderBy: { createdAt: "desc" } }) : Promise.resolve(null),
    onboardingEnabled ? prisma.onboardingMilestone.findMany({ where: { gymId: gym.id, memberId: member.id }, orderBy: { dayNumber: "asc" } }) : Promise.resolve([]),
    amenityEnabled ? prisma.amenityCreditBalance.findMany({ where: { gymId: gym.id, memberId: member.id } }) : Promise.resolve([]),
  ]);
  const assignedTrainerCanViewDiet = ctx.role === "TRAINER" && Boolean(ctx.trainerId && await prisma.personalTrainingSession.findFirst({where:{gymId:gym.id,memberId:member.id,trainerId:ctx.trainerId,status:"ACTIVE"},select:{id:true}}));

  const ptPackages = await prisma.personalTrainingSession.findMany({
    where: { memberId: member.id, gymId: gym.id },
    orderBy: { startDate: "desc" },
    take: 10,
    include: {
      trainer: { select: { name: true } },
      payments: { where: { isReversed: false }, select: { amount: true } },
    },
  });

  // One-tap invite to the member app (signed 7-day sign-in link).
  let appInvite: string | null = null;
  if (!isMasked) {
    try {
      const link = `${await getAppBaseUrl()}/m/auth/link?t=${encodeURIComponent(signMemberLink(member.id))}`;
      appInvite = waMeLink(
        member.phoneNumber,
        `Hi ${member.fullName.split(" ")[0]}, here's your ${gym.name} Member Pass: digital card, check-in QR, attendance streak and receipts. Tap to open, then "Add to Home Screen": ${link}`,
      );
    } catch {
      appInvite = null;
    }
  }

  const currentMembership = member.memberships[0];
  const membershipHistory = member.memberships.slice(1);

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      {typeof done === "string" && DONE_MESSAGES[done] && <CompletionBanner message={DONE_MESSAGES[done]} />}
      <div className="flex items-center justify-between border-b border-border pb-4">
        <h1 className="text-3xl font-bold tracking-tight">Member Profile</h1>
        <div className="flex flex-wrap items-center gap-3">
          <Link 
            href={`/members/${member.id}/edit`}
            className="inline-flex items-center justify-center rounded-md text-sm font-medium border border-border bg-background hover:bg-zinc-100 dark:hover:bg-zinc-800 h-9 px-4 transition-colors"
          >
            Edit Member
          </Link>
          <WhatsAppButton href={appInvite} label="Send app link" size="md" />
          <Link 
            href={`/memberships/renew?memberId=${member.id}`}
            className="inline-flex items-center justify-center rounded-md text-sm font-medium bg-brand-500 text-white hover:bg-brand-600 h-9 px-4 transition-colors"
          >
            Renew Membership
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6 [&>*]:min-w-0">
        {/* Personal Information */}
        <div className="md:col-span-1 space-y-6">
          <div className="rounded-xl border border-border bg-card p-6">
            <div className="flex items-center gap-4 mb-4">
              <div className="h-16 w-16 shrink-0 rounded-full bg-brand-100 dark:bg-brand-900/30 text-brand-600 flex items-center justify-center">
                <User size={32} />
              </div>
              <div className="min-w-0">
                <h2 className="text-xl font-bold break-words">{member.fullName}</h2>
                <p className="text-sm text-zinc-500">{member.memberId}</p>
              </div>
            </div>
            
            <dl className="space-y-4 text-sm">
              <div>
                <dt className="text-zinc-500 font-medium">Phone Number</dt>
                <dd className="font-medium mt-1 tabular-nums">{formatMemberPhone(member.phoneNumber, isMasked)}</dd>
              </div>
              {member.emailAddress && (
                <div>
                  <dt className="text-zinc-500 font-medium">Email Address</dt>
                  <dd className="font-medium mt-1">{member.emailAddress}</dd>
                </div>
              )}
              <div>
                <dt className="text-zinc-500 font-medium">Joined</dt>
                <dd className="font-medium mt-1">{formatIst(member.createdAt, 'dd MMM yyyy')}</dd>
              </div>
              <div><dt className="text-zinc-500 font-medium">Body metrics · BMI {calculateBmi(member.heightCm, member.weightKg) ?? "—"}</dt><dd className="font-medium mt-1">{member.heightCm ?? "—"} cm · {member.weightKg ?? "—"} kg</dd><dd className="text-xs text-zinc-500">{member.fitnessGoal?.replaceAll("_", " ") ?? "Goal not set"} · {member.dietPreference ?? "Diet not set"}</dd></div>
            </dl>
            <details className="mt-4"><summary className="cursor-pointer text-sm text-cyan-400">Edit body metrics</summary><form action={async (fd: FormData)=>{ "use server"; await updateMemberMetrics(member.id,{heightCm:fd.get("heightCm")?Number(fd.get("heightCm")):null,weightKg:fd.get("weightKg")?Number(fd.get("weightKg")):null,fitnessGoal:String(fd.get("fitnessGoal")||""),dietPreference:String(fd.get("dietPreference")||"")}) }} className="mt-3 space-y-2"><input aria-label="Height in centimeters" name="heightCm" type="number" min="50" max="260" step="0.1" defaultValue={member.heightCm ?? ""} placeholder="Height (cm)" className="h-9 w-full rounded border border-border bg-background px-2"/><input aria-label="Weight in kilograms" name="weightKg" type="number" min="20" max="350" step="0.1" defaultValue={member.weightKg ?? ""} placeholder="Weight (kg)" className="h-9 w-full rounded border border-border bg-background px-2"/><button className="rounded bg-brand-500 px-3 py-2 text-xs text-white">Save metrics</button></form></details>
          </div>

          {/* Gate access */}
          <div className="rounded-xl border border-border bg-card p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 font-semibold"><Fingerprint className="h-5 w-5 text-cyan-400" aria-hidden="true" /> Gate access</h3>
              {access.allowed ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs font-medium text-emerald-300">
                  <CheckCircle2 className="h-3 w-3" aria-hidden="true" /> Allowed
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2 py-0.5 text-xs font-medium text-rose-300">
                  <ShieldAlert className="h-3 w-3" aria-hidden="true" /> {VERIFIED_STATUS_LABELS[access.status]}
                </span>
              )}
            </div>
            <p className="text-xs text-zinc-500">
              Device status: <span className="font-mono text-slate-300">{member.accessStatus}</span>
              {lastGate && <> · Last gate event {formatIst(lastGate.checkIn, "dd MMM, hh:mm a")}{lastGate.verifiedStatus !== "ALLOWED" && " (denied)"}</>}
            </p>
            <MemberAccessForm
              memberId={member.id}
              biometricId={member.biometricId}
              accessCardNo={member.accessCardNo}
              suspended={member.accessStatus === "SUSPENDED"}
              roaming={member.isRoamingAllowed}
              chainName={chainName}
            />
          </div>
        </div>

        {/* Memberships & Payments */}
        <div className="md:col-span-2 space-y-6">
          {onboardingEnabled && milestones.length > 0 && <OnboardingChecklist rows={milestones} />}
          {amenityEnabled && <AmenityCreditsPanel memberId={member.id} balances={amenityBalances} manager={can(ctx.role,"settings.manage")} />}
          {dietEnabled && (can(ctx.role, "desk.operate") || assignedTrainerCanViewDiet) && <DietPlanBuilder memberId={member.id} initial={dietPlan ? {dailyCalories:dietPlan.dailyCalories,proteinGrams:dietPlan.proteinGrams,carbsGrams:dietPlan.carbsGrams,fatGrams:dietPlan.fatGrams,mealsJson:dietPlan.mealsJson,notes:dietPlan.notes} : undefined} />}
          
          {/* Current Membership */}
          <div className="rounded-xl border border-border bg-card overflow-hidden">
            <div className="bg-zinc-50/50 dark:bg-zinc-900/50 px-6 py-4 border-b border-border flex items-center gap-2">
              <Calendar className="h-5 w-5 text-brand-500" />
              <h3 className="font-semibold text-lg">Current Membership</h3>
            </div>
            {currentMembership ? (() => {
              const { totalPaid, balance } = membershipBalance(currentMembership);
              const isPaid = balance <= 0;

              return (
                <div className="p-6">
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <p className="text-sm text-zinc-500 font-medium">Plan</p>
                      <p className="font-medium mt-1">{currentMembership.plan?.name || "Custom"}</p>
                    </div>
                    <div>
                      <p className="text-sm text-zinc-500 font-medium">Validity</p>
                      <p className="font-medium mt-1">
                        {formatIst(currentMembership.startDate, 'dd MMM yy')} to {formatIst(currentMembership.endDate, 'dd MMM yy')}
                      </p>
                    </div>
                    <div>
                      <p className="text-sm text-zinc-500 font-medium">Fee</p>
                      <p className="font-medium mt-1">₹{currentMembership.fee}</p>
                    </div>
                    <div>
                      <p className="text-sm text-zinc-500 font-medium">Payment Status</p>
                      <p className="font-medium mt-1">
                        {isPaid ? (
                          <span className="text-emerald-400 inline-flex items-center gap-1"><CheckCircle2 className="h-4 w-4"/> Paid ({formatINR(totalPaid)})</span>
                        ) : (
                          <span className="text-amber-400 inline-flex items-center gap-1"><AlertCircle className="h-4 w-4"/> Balance {formatINR(balance)}</span>
                        )}
                      </p>
                    </div>
                  </div>
                  {!isPaid && (
                    <RecordPaymentForm 
                      membershipId={currentMembership.id}
                      memberId={member.id}
                      balance={balance}
                    />
                  )}
                  <FreezeMembershipCard
                    membershipId={currentMembership.id}
                    memberId={member.id}
                    membershipEndDate={currentMembership.endDate}
                    activeFreeze={currentMembership.freezes?.find((f) => f.status === "ACTIVE") ?? null}
                    canManage={can(ctx.role, "finance.view")}
                  />
                </div>
              );
            })() : (
              <div className="p-6 text-zinc-500 text-sm">No active membership found.</div>
            )}
          </div>

          {/* Personal training */}
          {ptPackages.length > 0 && (
            <div className="rounded-xl border border-border bg-card overflow-hidden">
              <div className="bg-zinc-50/50 dark:bg-zinc-900/50 px-6 py-4 border-b border-border flex items-center justify-between">
                <h3 className="font-semibold text-lg">Personal Training</h3>
                <Link href="/trainers" className="text-xs text-cyan-400 hover:underline">Trainers &amp; PT →</Link>
              </div>
              <ul className="divide-y divide-border">
                {ptPackages.map((p) => {
                  const { paid, balance } = ptBalance(p.packageFee, p.payments);
                  return (
                    <li key={p.id} className="flex flex-col gap-2 px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <p className="font-medium">{ptPackageLabel(p.totalSessions, p.trainer.name)}</p>
                        <p className="text-xs text-zinc-500">
                          {p.completedSessions}/{p.totalSessions} done · {formatIst(p.startDate, "dd MMM yy")} – {formatIst(p.endDate, "dd MMM yy")} ·{" "}
                          <span className={p.status === "ACTIVE" ? "text-cyan-400" : p.status === "COMPLETED" ? "text-emerald-400" : "text-rose-400"}>
                            {p.status.toLowerCase()}
                          </span>
                        </p>
                      </div>
                      <div className="text-right text-sm">
                        <p className="tabular">{formatRupees(paid)} / {formatRupees(p.packageFee)}</p>
                        {balance > 0.009 && p.status !== "CANCELLED" ? (
                          <Link
                            href={`/payments/new?ptPackageId=${p.id}`}
                            className="mt-1 inline-flex h-8 items-center rounded-md bg-emerald-500 px-3 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
                          >
                            Collect {formatRupees(balance)}
                          </Link>
                        ) : balance <= 0.009 ? (
                          <span className="text-xs text-emerald-400">Paid</span>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {/* Payment History */}
          <div className="rounded-xl border border-border bg-card overflow-hidden">
            <div className="bg-zinc-50/50 dark:bg-zinc-900/50 px-6 py-4 border-b border-border flex items-center gap-2">
              <CreditCard className="h-5 w-5 text-brand-500" />
              <h3 className="font-semibold text-lg">Payment History</h3>
            </div>
            <div className="p-0 overflow-x-auto">
              <table className="w-full text-sm text-left whitespace-nowrap">
                <thead className="bg-background border-b border-border text-zinc-500">
                  <tr>
                    <th className="px-6 py-3 font-medium">Date</th>
                    <th className="px-6 py-3 font-medium">Amount</th>
                    <th className="px-6 py-3 font-medium">Method</th>
                    <th className="px-6 py-3 font-medium">Recorded By</th>
                    <th className="px-6 py-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {member.payments.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-6 py-4 text-zinc-500 text-center">No payments recorded.</td>
                    </tr>
                  ) : member.payments.map(p => (
                    <tr key={p.id}>
                      <td className="px-6 py-3">{formatIst(p.date, 'dd MMM yyyy')}</td>
                      <td className="px-6 py-3 font-medium text-emerald-500">₹{p.amount}</td>
                      <td className="px-6 py-3">{p.isSplitPayment ? "Split (Cash + UPI)" : PAYMENT_MODE_LABELS[p.mode]}</td>
                      <td className="px-6 py-3">{p.recordedBy?.name || "System"}</td>
                      <td className="px-6 py-3 text-right">
                        <a 
                          href={`/receipts/${p.id}`}
                          className="inline-flex items-center justify-center rounded-md text-xs font-medium border border-border hover:bg-slate-800/70 transition-colors h-7 px-3"
                        >
                          View Receipt
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          
          {/* Membership History */}
          {membershipHistory.length > 0 && (
            <div className="rounded-xl border border-border bg-card overflow-hidden">
              <div className="bg-zinc-50/50 dark:bg-zinc-900/50 px-6 py-4 border-b border-border flex items-center gap-2">
                <Clock className="h-5 w-5 text-zinc-500" />
                <h3 className="font-semibold text-lg">Past Memberships</h3>
              </div>
              <div className="p-0 overflow-x-auto">
                <table className="w-full text-sm text-left whitespace-nowrap">
                  <thead className="bg-background border-b border-border text-zinc-500">
                    <tr>
                      <th className="px-6 py-3 font-medium">Plan</th>
                      <th className="px-6 py-3 font-medium">Dates</th>
                      <th className="px-6 py-3 font-medium text-right">Fee</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {membershipHistory.map(mh => (
                      <tr key={mh.id}>
                        <td className="px-6 py-3">{mh.plan?.name || "Custom"}</td>
                        <td className="px-6 py-3 text-zinc-500">{formatIst(mh.startDate, 'dd MMM yy')} - {formatIst(mh.endDate, 'dd MMM yy')}</td>
                        <td className="px-6 py-3 text-right">₹{mh.fee}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

        </div>
      </div>
    </div>
  );
}
