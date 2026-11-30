import { requirePageCapability } from "@/lib/auth-guard";
import { connection } from "next/server";
import { BellRing, CalendarClock, Trophy, UsersRound } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { getCurrentGym } from "@/lib/gym";
import { needsFollowUpToday, type LeadDTO } from "@/lib/crm";
import { istDateKey } from "@/lib/time";
import LeadsBoard from "@/components/leads/LeadsBoard";
import RateCardQrPoster from "@/components/RateCardQrPoster";
import { requireFeatureForPage } from "@/lib/feature-flags";
import { shouldMaskPhones, formatMemberPhone } from "@/lib/phone-mask";

const CLOSED_LEAD_WINDOW_DAYS = 45;

export default async function LeadsPage({ searchParams }: PageProps<"/leads">) {
  await connection();
  const ctx = await requirePageCapability("desk.operate");
  const sp = await searchParams;
  const view = sp.view === "table" ? "table" : "kanban";
  const gym = await getCurrentGym();
  const isMasked = await shouldMaskPhones(gym.id, ctx.role);
  await requireFeatureForPage(gym.id, "leads_board");
  const now = new Date();
  const closedSince = new Date(now.getTime() - CLOSED_LEAD_WINDOW_DAYS * 24 * 60 * 60 * 1000);

  const [rows, trainers, wonThisMonth] = await Promise.all([
    prisma.lead.findMany({
      // Open leads always; won/lost only recently, to keep the board focused.
      where: {
        gymId: gym.id,
        OR: [{ status: { notIn: ["WON", "LOST"] } }, { updatedAt: { gte: closedSince } }],
      },
      orderBy: [{ trialDate: "asc" }, { createdAt: "desc" }],
      include: { assignedTrainer: { select: { name: true } } },
      take: 100,
    }),
    prisma.trainer.findMany({ where: { gymId: gym.id, isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true }, take: 100 }),
    prisma.lead.count({
      where: { gymId: gym.id, status: "WON", updatedAt: { gte: new Date(`${istDateKey(now).slice(0, 7)}-01T00:00:00+05:30`) } },
    }),
  ]);

  const leads: LeadDTO[] = rows.map((l) => ({
    id: l.id,
    name: l.name,
    phone: formatMemberPhone(l.phone, isMasked),
    email: l.email,
    source: l.source,
    status: l.status,
    fitnessGoal: l.fitnessGoal,
    budget: l.budget,
    notes: l.notes,
    assignedTrainerId: l.assignedTrainerId,
    assignedTrainerName: l.assignedTrainer?.name ?? null,
    trialDate: l.trialDate?.toISOString() ?? null,
    trialAttended: l.trialAttended,
    lostReason: l.lostReason,
    convertedMemberId: l.convertedMemberId,
    followUpDueDate: l.followUpDueDate?.toISOString() ?? null,
    instagramPostId: l.instagramPostId ?? null,
    lastContactedAt: l.lastContactedAt?.toISOString() ?? null,
    createdAt: l.createdAt.toISOString(),
  }));

  const open = leads.filter((l) => l.status !== "WON" && l.status !== "LOST").length;
  const followUp = leads.filter((l) => needsFollowUpToday(l, now)).length;
  const trials = leads.filter((l) => l.status === "TRIAL_SCHEDULED").length;

  const stats = [
    { label: "Open leads", value: open, icon: UsersRound, tone: "text-cyan-400" },
    { label: "Follow up today", value: followUp, icon: BellRing, tone: "text-amber-400" },
    { label: "Trials booked", value: trials, icon: CalendarClock, tone: "text-violet-400" },
    { label: "Won this month", value: wonThisMonth, icon: Trophy, tone: "text-emerald-400" },
  ];

  return (
    <div className="mx-auto max-w-[1400px] space-y-6">
      <div className="border-b border-slate-800 pb-5">
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Leads CRM</h1>
        <p className="mt-1 text-sm text-slate-400">Walk-ins, ads and referrals — from first enquiry to paying member.</p>
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {stats.map((s) => (
          <div key={s.label} className="card-surface p-4">
            <div className="flex items-center justify-between">
              <p className="text-[11px] tracking-wider text-slate-500 uppercase">{s.label}</p>
              <s.icon className={`h-4 w-4 ${s.tone}`} aria-hidden="true" />
            </div>
            <p className="mt-1 text-2xl font-bold text-slate-100 tabular">{s.value}</p>
          </div>
        ))}
      </div>

      {gym.slug && <RateCardQrPoster gymName={gym.name} gymSlug={gym.slug} />}

      <LeadsBoard leads={leads} trainers={trainers} gymName={gym.name} initialView={view} nowIso={now.toISOString()} />
    </div>
  );
}
