"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/backend/prisma";
import { requireCapability } from "@/backend/auth-guard";
import { getCurrentGymId } from "@/backend/gym";
import { normalizeIndianPhone } from "@/shared/phone";
import { parseIstTimestamp } from "@/shared/time";
import { LEAD_SOURCES, LEAD_STATUSES, type LeadStatusValue } from "@/shared/crm";
import type { LeadSource } from "@prisma/client";
import { assertFeatureForAction } from "@/backend/feature-flags";

export interface LeadFormState {
  ok?: boolean;
  error?: string;
  fieldErrors?: Partial<Record<"name" | "phone" | "email" | "trialDate" | "budget", string>>;
}

export interface LeadActionResult {
  ok: boolean;
  error?: string;
}

function text(fd: FormData, key: string): string {
  const v = fd.get(key);
  return typeof v === "string" ? v.trim() : "";
}

function revalidateLeads() {
  revalidatePath("/leads");
  revalidatePath("/", "layout"); // sidebar follow-up badge
}

const createSchema = z.strictObject({
  name: z.string().min(2, "Enter the lead's name").max(80),
  email: z.union([z.literal(""), z.email("Enter a valid email")]),
  source: z.enum(LEAD_SOURCES),
  fitnessGoal: z.string().max(60),
  notes: z.string().max(1000),
  assignedTrainerId: z.string().max(60),
});

export async function createLead(_prev: LeadFormState, fd: FormData): Promise<LeadFormState> {
  await requireCapability("desk.operate");
  const gymId = await getCurrentGymId();
  await assertFeatureForAction(gymId, "leads_board");

  const parsed = createSchema.safeParse({
    name: text(fd, "name"),
    email: text(fd, "email"),
    source: text(fd, "source") || "WALK_IN",
    fitnessGoal: text(fd, "fitnessGoal"),
    notes: text(fd, "notes"),
    assignedTrainerId: text(fd, "assignedTrainerId"),
  });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue?.path[0];
    return {
      error: issue?.message ?? "Invalid lead details",
      fieldErrors: field === "name" || field === "email" ? { [field]: issue?.message } : undefined,
    };
  }

  const phone = normalizeIndianPhone(text(fd, "phone"));
  if (!phone) return { error: "Enter a valid 10-digit Indian mobile number.", fieldErrors: { phone: "Invalid mobile number" } };

  const budgetRaw = text(fd, "budget");
  const budget = budgetRaw ? Number(budgetRaw) : null;
  if (budget !== null && (!Number.isFinite(budget) || budget < 0)) {
    return { error: "Budget must be a positive amount.", fieldErrors: { budget: "Invalid amount" } };
  }

  const trialRaw = text(fd, "trialDate");
  const trialDate = trialRaw ? parseIstTimestamp(trialRaw) : null;
  if (trialRaw && !trialDate) return { error: "Pick a valid trial date and time.", fieldErrors: { trialDate: "Invalid date" } };

  const followUpRaw = text(fd, "followUpDueDate");
  const followUpDueDate = followUpRaw ? parseIstTimestamp(followUpRaw) : null;

  const { assignedTrainerId, ...data } = parsed.data;
  if (assignedTrainerId) {
    const trainer = await prisma.trainer.findFirst({ where: { id: assignedTrainerId, gymId }, select: { id: true } });
    if (!trainer) return { error: "Selected trainer not found." };
  }

  // Duplicate guards: an open lead or an existing member with the same mobile.
  const last10 = phone.national;
  const [openLead, member] = await Promise.all([
    prisma.lead.findFirst({
      where: { gymId, phone: phone.e164, status: { notIn: ["WON", "LOST"] } },
      select: { name: true, status: true },
    }),
    prisma.$queryRaw<{ fullName: string }[]>`
      SELECT "fullName" FROM "Member"
      WHERE "gymId" = ${gymId} AND RIGHT(REGEXP_REPLACE("phoneNumber", '[^0-9]', '', 'g'), 10) = ${last10}
      LIMIT 1`,
  ]);
  if (openLead) return { error: `${openLead.name} is already an open lead with this number.`, fieldErrors: { phone: "Duplicate lead" } };
  if (member.length) return { error: `${member[0]!.fullName} is already a member with this number.`, fieldErrors: { phone: "Existing member" } };

  await prisma.lead.create({
    data: {
      gymId,
      name: data.name,
      phone: phone.e164,
      email: data.email || null,
      source: data.source as LeadSource,
      fitnessGoal: data.fitnessGoal || null,
      notes: data.notes || null,
      budget,
      trialDate,
      followUpDueDate,
      status: trialDate ? "TRIAL_SCHEDULED" : "NEW",
      assignedTrainerId: assignedTrainerId || null,
    },
  });
  revalidateLeads();
  return { ok: true };
}

const moveSchema = z.strictObject({
  status: z.enum(LEAD_STATUSES),
  trialDate: z.string().optional(),
  lostReason: z.string().max(80).optional(),
});

/**
 * Moves a lead between pipeline stages. WON is only reachable through
 * "Convert to member" so every win is linked to a real member record.
 */
export async function updateLeadStatus(
  leadId: string,
  status: LeadStatusValue,
  extra: { trialDate?: string; lostReason?: string } = {},
): Promise<LeadActionResult> {
  await requireCapability("desk.operate");
  const gymId = await getCurrentGymId();
  await assertFeatureForAction(gymId, "leads_board");
  const parsed = moveSchema.safeParse({ status, ...extra });
  if (!parsed.success) return { ok: false, error: "Invalid status change." };
  if (status === "WON") return { ok: false, error: "Use “Convert to member” to mark a lead as won." };

  const lead = await prisma.lead.findFirst({ where: { id: leadId, gymId }, select: { status: true, trialDate: true } });
  if (!lead) return { ok: false, error: "Lead not found." };
  if (lead.status === "WON") return { ok: false, error: "This lead is already a member." };

  const trialDate = parsed.data.trialDate ? parseIstTimestamp(parsed.data.trialDate) : null;
  if (status === "TRIAL_SCHEDULED" && !trialDate && !lead.trialDate) {
    return { ok: false, error: "Pick a trial date and time." };
  }
  if (status === "LOST" && !parsed.data.lostReason?.trim()) {
    return { ok: false, error: "Select why the lead was lost." };
  }

  await prisma.lead.update({
    where: { id: leadId },
    data: {
      status,
      ...(trialDate ? { trialDate } : {}),
      ...(status === "TRIAL_ATTENDED" ? { trialAttended: true } : {}),
      ...(status === "CONTACTED" ? { lastContactedAt: new Date() } : {}),
      lostReason: status === "LOST" ? parsed.data.lostReason!.trim() : null,
    },
  });
  revalidateLeads();
  return { ok: true };
}

/** Called when staff open a WhatsApp follow-up: NEW leads advance to CONTACTED. */
export async function markLeadContacted(leadId: string): Promise<LeadActionResult> {
  await requireCapability("desk.operate");
  const gymId = await getCurrentGymId();
  const now = new Date();
  const [advanced, touched] = await prisma.$transaction(async (tx) => [
    await tx.lead.updateMany({ where: { id: leadId, gymId, status: "NEW" }, data: { status: "CONTACTED", lastContactedAt: now } }),
    await tx.lead.updateMany({ where: { id: leadId, gymId, status: { not: "NEW" } }, data: { lastContactedAt: now } }),
  ]);
  if (!advanced.count && !touched.count) return { ok: false, error: "Lead not found." };
  revalidateLeads();
  return { ok: true };
}

export async function assignLeadTrainer(leadId: string, trainerId: string | null): Promise<LeadActionResult> {
  await requireCapability("desk.operate");
  const gymId = await getCurrentGymId();
  if (trainerId) {
    const t = await prisma.trainer.findFirst({ where: { id: trainerId, gymId }, select: { id: true } });
    if (!t) return { ok: false, error: "Trainer not found." };
  }
  const res = await prisma.lead.updateMany({ where: { id: leadId, gymId }, data: { assignedTrainerId: trainerId } });
  if (!res.count) return { ok: false, error: "Lead not found." };
  revalidateLeads();
  return { ok: true };
}
