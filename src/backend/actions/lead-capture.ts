"use server";

import { getGymSubscriptionLifecycle } from "@/backend/entitlements";
import { publicErrorMessage } from "@/backend/safe-error";
import { prisma } from "@/backend/prisma";
import { isFeatureEnabled } from "@/backend/feature-flags";
import { hitPlanRateLimit } from "@/backend/plan-rules";
import { clientIp } from "@/backend/client-ip";
import { headers } from "next/headers";
import { z } from "zod";

const leadCaptureSchema = z.strictObject({
  gymSlug: z.string().min(1, "Invalid gym identifier"),
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(100, "Name too long"),
  phone: z.string().trim().regex(/^(\+91[\-\s]?)?[6-9]\d{9}$/, "Please enter a valid 10-digit Indian mobile number"),
  fitnessGoal: z.string().trim().max(100).optional().nullable(),
  refPostId: z.string().trim().optional().nullable(),
  honeypot: z.string().max(0, "Spam detected"),
});

export interface PlanDto {
  id: string;
  name: string;
  durationUnit: string;
  durationMonths: number | null;
  durationDays: number | null;
  fee: number;
}

export interface RateCardCaptureResult {
  success?: boolean;
  error?: string;
  plans?: PlanDto[];
  leadName?: string;
}

export async function submitRateCardLead(
  prevState: RateCardCaptureResult | null,
  formData: FormData
): Promise<RateCardCaptureResult> {
  try {
    const rawData = {
      gymSlug: String(formData.get("gymSlug") || ""),
      name: String(formData.get("name") || ""),
      phone: String(formData.get("phone") || ""),
      fitnessGoal: formData.get("fitnessGoal") ? String(formData.get("fitnessGoal")) : null,
      refPostId: formData.get("refPostId") ? String(formData.get("refPostId")) : null,
      honeypot: String(formData.get("website") || ""),
    };

    const parsed = leadCaptureSchema.safeParse(rawData);
    if (!parsed.success) {
      return { error: parsed.error.issues[0]?.message || "Invalid input." };
    }

    const { gymSlug, name, phone, fitnessGoal, refPostId } = parsed.data;

    const gym = await prisma.gym.findUnique({
      where: { slug: gymSlug },
      select: { id: true },
    });

    if (!gym) {
      return { error: "Gym not found." };
    }

    const { status } = await getGymSubscriptionLifecycle(gym.id);
    if (status === "SUSPENDED" || status === "NOT_FOUND") return { error: "Rate card is currently unavailable." };

    // 1. Feature flag guard
    const enabled = await isFeatureEnabled(gym.id, "public_rate_card");
    if (!enabled) {
      return { error: "Rate card is currently unavailable." };
    }

    // 2. Rate limiting
    try {
      const hdrs = await headers();
      const ip = clientIp(hdrs);
      const rl = await hitPlanRateLimit(gym.id, "publicLeadsPer10Min", ip ?? "unknown");
      if (rl.limited) {
        return { error: "Too many submissions. Please wait a few minutes." };
      }
    } catch {
      // Outside request context (e.g. tests or direct action invocation)
    }

    // Clean & normalize phone number
    const cleanDigits = phone.replace(/\D/g, "").slice(-10);
    const normalizedPhone = `+91${cleanDigits}`;

    // Verify if refPostId matches an active InstagramPost for this gym
    let linkedInstagramPostId: string | null = null;
    let source: "RATE_CARD_QR" | "INSTAGRAM" = "RATE_CARD_QR";

    if (refPostId) {
      const igPost = await prisma.instagramPost.findFirst({
        where: { id: refPostId, gymId: gym.id },
        select: { id: true },
      });
      if (igPost) {
        linkedInstagramPostId = igPost.id;
        source = "INSTAGRAM";
      }
    }

    // Create lead record in this gym
    await prisma.lead.create({
      data: {
        gymId: gym.id,
        name,
        phone: normalizedPhone,
        fitnessGoal: fitnessGoal || null,
        source,
        status: "NEW",
        instagramPostId: linkedInstagramPostId,
      },
    });

    // Fetch active membership plans
    const plans = await prisma.membershipPlan.findMany({
      where: { gymId: gym.id, isActive: true },
      orderBy: [{ durationMonths: "asc" }, { durationDays: "asc" }],
      select: {
        id: true,
        name: true,
        durationUnit: true,
        durationMonths: true,
        durationDays: true,
        fee: true,
      },
    });

    return {
      success: true,
      leadName: name,
      plans: plans.map((p) => ({
        id: p.id,
        name: p.name,
        durationUnit: p.durationUnit,
        durationMonths: p.durationMonths,
        durationDays: p.durationDays,
        fee: p.fee,
      })),
    };
  } catch (err) {
    return { error: publicErrorMessage(err, "Submission failed. Please try again.") };
  }
}
