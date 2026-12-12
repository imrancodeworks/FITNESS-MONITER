import { z } from "zod";
import { FEATURE_FLAGS } from "@/shared/plan-catalog";

export const CreatePlatformGymSchema = z.object({
  name: z.string().trim().min(2).max(120),
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9](?:[a-z0-9-]{1,60}[a-z0-9])$/),
  ownerEmail: z.string().trim().email().max(254),
  ownerName: z.string().trim().min(2).max(100),
  password: z.string().min(12).max(200),
  planTier: z.enum(["STARTER", "GROWTH_PRO", "ENTERPRISE"]),
  status: z.enum(["TRIAL", "ACTIVE"]),
  endsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
}).strict();

export const PlatformGymMutationSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("extend"), days: z.union([z.literal(30), z.literal(90), z.literal(365)]) }).strict(),
  z.object({ action: z.literal("extend-custom"), endsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).strict(),
  z.object({ action: z.literal("tier"), planTier: z.enum(["STARTER", "GROWTH_PRO", "ENTERPRISE"]) }).strict(),
  z.object({ action: z.literal("suspend"), reason: z.string().trim().min(4).max(1000) }).strict(),
  z.object({ action: z.literal("reactivate"), reason: z.string().trim().min(4).max(1000) }).strict(),
  z.object({ action: z.literal("limits"), maxActiveMembers: z.number().int().min(1).max(100000), maxStaffUsers: z.number().int().min(1).max(1000), note: z.string().trim().max(500).optional() }).strict(),
  z.object({ action: z.literal("reset-password"), email: z.string().trim().toLowerCase().email().max(254) }).strict(),
  z.object({ action: z.literal("override"), featureKey: z.enum(FEATURE_FLAGS), enabled: z.boolean().nullable() }).strict(),
]);

export const PlatformPlanRuleSchema = z.union([
  z.object({ reset: z.literal(true) }).strict(),
  z.object({
    maxActiveMembers: z.number().int().min(1).max(100000),
    maxStaffUsers: z.number().int().min(1).max(1000),
    monthlyInr: z.number().int().min(0).max(1_000_000),
    features: z.array(z.enum(FEATURE_FLAGS)).max(FEATURE_FLAGS.length),
    rateLimits: z.record(z.string().max(64), z.number().int().min(0).max(100000)),
    applyToExistingGyms: z.boolean(),
  }).strict(),
]);

/** null = use the plan default (Enterprise unlimited, other plans 1 branch). */
const BranchLimit = z.number().int().min(1).max(500).nullable();

export const CreateChainSchema = z.object({
  name: z.string().trim().min(2).max(120),
  ownerEmail: z.string().trim().email().max(254),
  maxBranches: BranchLimit,
}).strict();

export const ChainMutationSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("update"), name: z.string().trim().min(2).max(120), maxBranches: BranchLimit }).strict(),
  z.object({ action: z.literal("add-branch"), gymId: z.string().min(1).max(100), branchCode: z.string().trim().max(20).optional() }).strict(),
  z.object({ action: z.literal("remove-branch"), gymId: z.string().min(1).max(100) }).strict(),
  z.object({ action: z.literal("set-owner"), email: z.string().trim().email().max(254) }).strict(),
  z.object({ action: z.literal("remove-owner"), userId: z.string().min(1).max(100) }).strict(),
]);
