import { getCurrentGym } from "@/backend/gym";
import { prisma } from "@/backend/prisma";
import { connection } from "next/server";
import AddMemberForm from "@/frontend/components/AddMemberForm";
import MemberUsageMeter from "@/frontend/components/members/MemberUsageMeter";
import { requirePageCapability } from "@/backend/auth-guard";
import { admissionFeeFor } from "@/backend/gym-settings";
import { isFeatureEnabled } from "@/backend/feature-flags";

export default async function NewMemberPage({ searchParams }: PageProps<"/members/new">) {
  await connection();
  await requirePageCapability("desk.operate");
  const gym = await getCurrentGym();
  const leadId = (await searchParams).leadId;

  // "Convert to member" from the Leads CRM pre-fills the form from the lead.
  const lead = typeof leadId === "string"
    ? await prisma.lead.findFirst({
        where: { id: leadId, gymId: gym.id, status: { not: "WON" }, convertedMemberId: null },
        select: { id: true, name: true, phone: true, email: true, notes: true, fitnessGoal: true, source: true },
      })
    : null;
  const [plans, count, referralEnabled] = await Promise.all([
    prisma.membershipPlan.findMany({
      where: { gymId: gym.id, isActive: true },
      orderBy: { order: "asc" },
    }),
    prisma.member.count({ where: { gymId: gym.id } }),
    isFeatureEnabled(gym.id, "referral_program"),
  ]);
  const activeMembers = referralEnabled ? await prisma.member.findMany({
      where: { gymId: gym.id, isArchived: false },
      select: { id: true, fullName: true, memberId: true },
      orderBy: { fullName: "asc" },
      take: 100,
    }) : [];
  const nextMemberId = `A1-${String(count + 1).padStart(3, "0")}`;
  
  // Display only — the server recomputes the admission fee when saving.
  const admissionFeeAmount = await admissionFeeFor(gym.id);
  const admissionFeeEnabled = admissionFeeAmount > 0;

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div className="flex items-center justify-between border-b border-border pb-4">
        <div className="space-y-2"><h1 className="text-3xl font-bold tracking-tight">Register New Member</h1><MemberUsageMeter gymId={gym.id} showUpgradeHint /></div>
      </div>

      {lead && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200">
          Converting lead <b>{lead.name}</b> — details are pre-filled. Saving links the member and marks the lead as <b>Won</b>.
        </div>
      )}

      <div className="rounded-xl border border-border bg-card p-6 shadow-sm">
        <AddMemberForm 
          plans={plans}
          nextMemberId={nextMemberId}
          admissionFeeEnabled={admissionFeeEnabled}
          admissionFeeAmount={admissionFeeAmount}
          activeMembers={activeMembers}
          referralEnabled={referralEnabled}
          prefill={lead ? {
            leadId: lead.id,
            fullName: lead.name,
            phone: lead.phone.replace(/^\+91/, ""),
            email: lead.email ?? "",
            notes: [lead.fitnessGoal && `Goal: ${lead.fitnessGoal}`, lead.notes].filter(Boolean).join("\n"),
          } : undefined}
        />
      </div>
    </div>
  );
}
