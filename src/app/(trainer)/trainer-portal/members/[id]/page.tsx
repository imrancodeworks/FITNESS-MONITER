import { notFound, redirect } from "next/navigation";
import { requirePageCapability } from "@/backend/auth-guard";
import { prisma } from "@/backend/prisma";
import { calculateBmi } from "@/backend/diet-engine";
import { isFeatureEnabled } from "@/backend/feature-flags";
import OnboardingChecklist from "@/frontend/components/member/OnboardingChecklist";
import DietPlanBuilder from "@/frontend/components/member/DietPlanBuilder";
import AmenityCreditsPanel from "@/frontend/components/member/AmenityCreditsPanel";

export default async function TrainerMemberProfile({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requirePageCapability("pt.punch");
  if (!ctx.trainerId) redirect("/trainer-portal");
  const id = (await params).id;
  const [dietEnabled, onboardingEnabled, amenityEnabled] = await Promise.all([
    isFeatureEnabled(ctx.homeGymId, "diet_plans"),
    isFeatureEnabled(ctx.homeGymId, "beginner_onboarding"),
    isFeatureEnabled(ctx.homeGymId, "amenity_credits"),
  ]);
  const member = await prisma.member.findFirst({
    where: { id, gymId: ctx.homeGymId, ptPackages: { some: { trainerId: ctx.trainerId, status: "ACTIVE" } } },
    select: { id: true, memberId: true, fullName: true, heightCm: true, weightKg: true, fitnessGoal: true, dietPreference: true },
  });
  if (!member) notFound();
  const [plan, milestones, balances] = await Promise.all([
    dietEnabled ? prisma.dietPlan.findFirst({ where: { gymId: ctx.homeGymId, memberId: id, isActive: true }, orderBy: { createdAt: "desc" } }) : Promise.resolve(null),
    onboardingEnabled ? prisma.onboardingMilestone.findMany({ where: { gymId: ctx.homeGymId, memberId: id }, orderBy: { dayNumber: "asc" }, select: { id: true, title: true, description: true, dayNumber: true, dueDate: true, status: true, notes: true } }) : Promise.resolve([]),
    amenityEnabled ? prisma.amenityCreditBalance.findMany({ where: { gymId: ctx.homeGymId, memberId: id }, select: { id: true, amenityType: true, remainingCredits: true, expiresAt: true } }) : Promise.resolve([]),
  ]);
  return <main className="mx-auto max-w-3xl space-y-5">
    <header><p className="text-xs text-cyan-400">Assigned client</p><h1 className="text-2xl font-bold">{member.fullName}</h1><p className="font-mono text-sm text-zinc-500">{member.memberId}</p></header>
    <section className="rounded-xl border border-border p-5"><h2 className="font-semibold">Body metrics</h2><p className="mt-2 text-sm">{member.heightCm ?? "—"} cm · {member.weightKg ?? "—"} kg · BMI {calculateBmi(member.heightCm, member.weightKg) ?? "—"}</p><p className="text-sm text-zinc-500">{member.fitnessGoal?.replaceAll("_", " ") ?? "Goal not set"} · {member.dietPreference ?? "Diet not set"}</p></section>
    {onboardingEnabled && milestones.length > 0 && <OnboardingChecklist rows={milestones} />}
    {dietEnabled && <DietPlanBuilder memberId={member.id} initial={plan ? { dailyCalories: plan.dailyCalories, proteinGrams: plan.proteinGrams, carbsGrams: plan.carbsGrams, fatGrams: plan.fatGrams, mealsJson: plan.mealsJson, notes: plan.notes } : undefined} />}
    {amenityEnabled && <AmenityCreditsPanel memberId={member.id} balances={balances} manager={false} />}
  </main>;
}
