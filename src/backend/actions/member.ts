"use server";
import { log } from "@/backend/logger";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { redirect } from "next/navigation";
import { z } from "zod";

import { prisma } from "@/backend/prisma";
import { syncMemberAccessSafely } from "@/backend/devices";
import { AuthorizationError, requireCapability } from "@/backend/auth-guard";
import { getCurrentGym } from "@/backend/gym";
import { modeFromLegacyMethod } from "@/shared/payments";
import { admissionFeeFor } from "@/backend/gym-settings";
import { IDEMPOTENCY_KEY_RE } from "@/shared/idempotency";
import { parseIstDay } from "@/shared/ist-date";
import { writeAudit } from "@/backend/audit";
import { BillingError, createMembershipWithPayment, uniqueViolationOn } from "@/backend/billing";
import { createOnboardingMilestones } from "@/backend/task5";
import { isFeatureEnabled } from "@/backend/feature-flags";
import { assertActiveMemberQuota, QuotaExceededError } from "@/backend/entitlements";
import { normalizeIndianPhone } from "@/shared/phone";
import type { Prisma } from "@prisma/client";

export interface MemberFormState {
  error?: string;
  field?: string;
}

const moneyField = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? Number(v) : 0))
  .refine((n) => Number.isFinite(n) && n >= 0, "Amounts cannot be negative.");

const optionalText = (max: number) =>
  z
    .string()
    .optional()
    .transform((v) => (v ?? "").trim().slice(0, max) || null);

const createSchema = z.strictObject({
  memberId: z.string().trim().min(1, "Member ID is required.").max(30),
  fullName: z.string().trim().min(2, "Enter the member's full name.").max(100),
  phoneNumber: z.string().trim().min(6, "Enter a valid phone number.").max(20),
  emailAddress: z.union([z.literal(""), z.email("Enter a valid email.")]).optional(),
  address: optionalText(300),
  notes: optionalText(1000),
  leadId: optionalText(64),
  referredByMemberId: optionalText(64),
  heightCm: z.string().optional().transform((v) => v?.trim() ? Number(v) : null).refine((n) => n === null || (Number.isFinite(n) && n >= 50 && n <= 260), "Height must be between 50 and 260 cm."),
  weightKg: z.string().optional().transform((v) => v?.trim() ? Number(v) : null).refine((n) => n === null || (Number.isFinite(n) && n >= 20 && n <= 350), "Weight must be between 20 and 350 kg."),
  fitnessGoal: z.enum(["FAT_LOSS", "MUSCLE_GAIN", "MAINTENANCE", "STRENGTH", "GENERAL_FITNESS"]).optional().or(z.literal("")),
  dietPreference: z.enum(["VEG", "NON_VEG", "EGGETARIAN", "VEGAN"]).optional().or(z.literal("")),
  planId: z.string().min(1, "Select a membership plan.").max(64),
  startDate: z.string(),
  discount: moneyField,
  amountPaid: moneyField,
  paymentMethod: z.string().max(20).optional(),
  idempotencyKey: z.string().regex(IDEMPOTENCY_KEY_RE).optional(),
});

function str(fd: FormData, key: string): string | undefined {
  const v = fd.get(key);
  return typeof v === "string" ? v : undefined;
}

class LeadAlreadyConverted extends Error {}
class FeatureDisabledError extends Error {}
/** A user-facing refusal raised inside the registration transaction. */
class RegistrationRefused extends Error {
  constructor(message: string, readonly field?: string) { super(message); }
}

/**
 * Indian mobiles are stored as the 10-digit national number, so "+91 98765 43210" and
 * "9876543210" are one member, not two. Anything else (a foreign number) is kept as typed.
 */
function canonicalPhone(raw: string): string {
  return normalizeIndianPhone(raw)?.national ?? raw.trim();
}

/** True when another member of this gym already has this number in any common spelling. */
async function phoneTaken(tx: Prisma.TransactionClient, gymId: string, raw: string, exceptMemberId?: string): Promise<boolean> {
  const n = normalizeIndianPhone(raw);
  const spellings = n ? [n.national, n.e164, n.digits, `0${n.national}`, `+91 ${n.national}`, `+91-${n.national}`] : [raw.trim()];
  const found = await tx.member.findFirst({ where: { gymId, phoneNumber: { in: spellings }, ...(exceptMemberId ? { id: { not: exceptMemberId } } : {}) }, select: { id: true } });
  return Boolean(found);
}

/**
 * Registration: member + first membership + optional first payment + lead
 * conversion, all in one transaction. Admission fee comes from THIS gym's
 * settings and GST from its GSTIN — never from the browser.
 */
export async function createMember(_prev: MemberFormState, formData: FormData): Promise<MemberFormState> {
  let session;
  try {
    session = await requireCapability("desk.operate");
  } catch (err) {
    if (err instanceof AuthorizationError) return { error: err.message };
    throw err;
  }
  const gym = await getCurrentGym();

  const parsed = createSchema.safeParse({
    memberId: str(formData, "memberId"),
    fullName: str(formData, "fullName"),
    phoneNumber: str(formData, "phoneNumber"),
    emailAddress: str(formData, "emailAddress") ?? "",
    address: str(formData, "address"),
    notes: str(formData, "notes"),
    leadId: str(formData, "leadId"),
    referredByMemberId: str(formData, "referredByMemberId"),
    heightCm: str(formData, "heightCm"), weightKg: str(formData, "weightKg"),
    fitnessGoal: str(formData, "fitnessGoal"), dietPreference: str(formData, "dietPreference"),
    planId: str(formData, "planId"),
    startDate: str(formData, "startDate") ?? "",
    discount: str(formData, "discount"),
    amountPaid: str(formData, "amountPaid"),
    paymentMethod: str(formData, "paymentMethod"),
    idempotencyKey: str(formData, "idempotencyKey") || undefined,
  });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { error: issue?.message ?? "Invalid member details.", field: issue?.path[0]?.toString() };
  }
  const d = parsed.data;
  const startDate = parseIstDay(d.startDate);
  if (!startDate) return { error: "Pick a valid start date.", field: "startDate" };

  const existingFor = async (key: string) =>
    prisma.membership.findUnique({ where: { gymId_idempotencyKey: { gymId: gym.id, idempotencyKey: key } }, select: { memberId: true } });

  // Replay of an already-successful submit (double-click, retry): no new rows.
  if (d.idempotencyKey) {
    const existing = await existingFor(d.idempotencyKey);
    if (existing) redirect(`/members/${existing.memberId}`);
  }

  const actor = { userId: session.userId, role: session.role };
  let memberDbId: string;
  try {
    memberDbId = await prisma.$transaction(async (tx) => {
      await assertActiveMemberQuota(gym.id, 1, tx);
      if (d.referredByMemberId && !(await isFeatureEnabled(gym.id, "referral_program", tx))) throw new FeatureDisabledError("Referral Program requires a Growth Pro plan or platform override.");
      const admissionFee = await admissionFeeFor(gym.id, tx);
      let referringMemberId: string | null = null;
      if (d.referredByMemberId) {
        const referrer = await tx.member.findFirst({
          where: { id: d.referredByMemberId, gymId: gym.id, isArchived: false },
          select: { id: true },
        });
        if (!referrer) throw new RegistrationRefused("Referring member not found in this gym.", "referredByMemberId");
        referringMemberId = referrer.id;
      }

      if (await phoneTaken(tx, gym.id, d.phoneNumber)) throw new RegistrationRefused("A member with this phone number already exists.", "phoneNumber");
      const member = await tx.member.create({
        data: {
          gymId: gym.id,
          memberId: d.memberId,
          fullName: d.fullName,
          phoneNumber: canonicalPhone(d.phoneNumber),
          emailAddress: d.emailAddress || null,
          address: d.address,
          notes: d.notes,
          heightCm: d.heightCm, weightKg: d.weightKg,
          fitnessGoal: d.fitnessGoal || null, dietPreference: d.dietPreference || null,
          referredByMemberId: referringMemberId,
          referralRewardStatus: referringMemberId ? "PENDING" : "NONE",
        },
        select: { id: true },
      });
      // Pass tx: a query on the global client would wait for a second pool connection,
      // which never frees up when DATABASE_URL has connection_limit=1 (serverless).
      if (await isFeatureEnabled(gym.id, "beginner_onboarding", tx)) await createOnboardingMilestones(tx, gym.id, member.id);
      await writeAudit(tx, {
        gymId: gym.id,
        action: "MEMBER_CREATED",
        actor,
        memberId: member.id,
        entity: "Member",
        entityId: member.id,
        after: {
          memberId: d.memberId,
          fullName: d.fullName,
          phoneNumber: canonicalPhone(d.phoneNumber),
          leadId: d.leadId,
          referredByMemberId: referringMemberId,
        },
      });

      await createMembershipWithPayment(tx, gym, actor, {
        memberId: member.id,
        planId: d.planId,
        start: { kind: "on", date: startDate },
        discount: d.discount,
        admissionFee,
        idempotencyKey: d.idempotencyKey ?? null,
        action: "MEMBERSHIP_CREATED",
        payment:
          d.amountPaid > 0
            ? {
                amount: d.amountPaid,
                mode: modeFromLegacyMethod(d.paymentMethod),
                isSplitPayment: false,
                splitCashAmount: null,
                splitUpiAmount: null,
                referenceNumber: "",
                notes: "",
              }
            : null,
      });

      // A lead can only be won once; a failed insert never leaves it marked WON.
      if (d.leadId) {
        const converted = await tx.lead.updateMany({
          where: { id: d.leadId, gymId: gym.id, convertedMemberId: null, status: { not: "WON" } },
          data: { status: "WON", convertedMemberId: member.id, lostReason: null },
        });
        if (converted.count !== 1) throw new LeadAlreadyConverted();
        await writeAudit(tx, {
          gymId: gym.id,
          action: "LEAD_CONVERTED",
          actor,
          memberId: member.id,
          entity: "Lead",
          entityId: d.leadId,
          after: { convertedMemberId: member.id, status: "WON" },
        });
      }
      return member.id;
    });
  } catch (err) {
    if (err instanceof QuotaExceededError) return { error: err.message };
    if (err instanceof FeatureDisabledError) return { error: err.message };
    if (err instanceof BillingError) return { error: err.message, field: err.field };
    if (err instanceof LeadAlreadyConverted) return { error: "This lead was already converted to a member." };
    if (err instanceof RegistrationRefused) return { error: err.message, field: err.field };
    if (d.idempotencyKey) {
      // A concurrent duplicate submit may have won the race.
      const existing = await existingFor(d.idempotencyKey);
      if (existing) redirect(`/members/${existing.memberId}`);
    }
    if (uniqueViolationOn(err, "phoneNumber")) return { error: "A member with this phone number already exists.", field: "phoneNumber" };
    if (uniqueViolationOn(err, "memberId")) return { error: "This Member ID is already taken.", field: "memberId" };
    log.error("actions.member", "createMember failed", err);
    return { error: "Could not register the member. Please try again." };
  }

  revalidatePath("/members");
  for (const path of ["/unpaid", "/partially-paid", "/payments", "/receipts", "/"]) revalidatePath(path);
  if (d.leadId) {
    revalidatePath("/leads");
    revalidatePath("/", "layout");
  }
  // New membership may grant or revoke gate access.
  after(() => syncMemberAccessSafely(memberDbId, { force: true }));
  redirect(`/members/${memberDbId}?done=created`);
}

const updateProfileSchema = z.strictObject({
  id: z.string().min(1).max(64),
  fullName: z.string().trim().min(2, "Enter the member's full name.").max(100),
  phoneNumber: z.string().trim().min(6, "Enter a valid phone number.").max(20).optional(),
  emailAddress: z.union([z.literal(""), z.email("Enter a valid email.")]).optional(),
  address: optionalText(300),
  notes: optionalText(1000),
});

/** Edit a member's contact details. Tenant-scoped; masked roles can never read or change the phone. */
export async function updateMemberProfile(_prev: MemberFormState, formData: FormData): Promise<MemberFormState> {
  let session;
  try {
    session = await requireCapability("desk.operate");
  } catch (err) {
    if (err instanceof AuthorizationError) return { error: err.message };
    throw err;
  }
  const gym = await getCurrentGym();
  const parsed = updateProfileSchema.safeParse({
    id: str(formData, "id"),
    fullName: str(formData, "fullName"),
    phoneNumber: str(formData, "phoneNumber"),
    emailAddress: str(formData, "emailAddress") ?? "",
    address: str(formData, "address"),
    notes: str(formData, "notes"),
  });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { error: issue?.message ?? "Invalid member details.", field: issue?.path[0]?.toString() };
  }
  const d = parsed.data;
  const { shouldMaskPhones } = await import("@/backend/phone-mask");
  const masked = await shouldMaskPhones(gym.id, session);
  try {
    await prisma.$transaction(async (tx) => {
      const before = await tx.member.findFirst({ where: { id: d.id, gymId: gym.id }, select: { id: true, fullName: true, emailAddress: true, address: true, notes: true } });
      if (!before) throw new Error("Member not found.");
      const changePhone = !masked && Boolean(d.phoneNumber);
      if (changePhone && (await phoneTaken(tx, gym.id, d.phoneNumber!, before.id))) throw new RegistrationRefused("A member with this phone number already exists.", "phoneNumber");
      const data = { fullName: d.fullName, emailAddress: d.emailAddress || null, address: d.address, notes: d.notes, ...(changePhone ? { phoneNumber: canonicalPhone(d.phoneNumber!) } : {}) };
      await tx.member.updateMany({ where: { id: before.id, gymId: gym.id }, data });
      await writeAudit(tx, { gymId: gym.id, action: "MEMBER_PROFILE_UPDATED", actor: { userId: session.userId, role: session.role }, entity: "Member", entityId: before.id, memberId: before.id, before: { fullName: before.fullName, emailAddress: before.emailAddress }, after: { fullName: data.fullName, emailAddress: data.emailAddress, phoneChanged: "phoneNumber" in data } });
    });
  } catch (err) {
    if (uniqueViolationOn(err, "phoneNumber")) return { error: "A member with this phone number already exists.", field: "phoneNumber" };
    if (err instanceof RegistrationRefused) return { error: err.message, field: err.field };
    if (err instanceof Error && err.message === "Member not found.") return { error: err.message };
    log.error("actions.member", "profile update failed", err);
    return { error: "Could not save changes. Please try again." };
  }
  revalidatePath(`/members/${d.id}`);
  revalidatePath("/members");
  redirect(`/members/${d.id}?done=updated`);
}
