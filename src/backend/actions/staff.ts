"use server";
import { rejoinDates } from "@/shared/payroll";
import { resetRateLimit } from "@/backend/rate-limit";
import { log } from "@/backend/logger";

import { randomInt } from "node:crypto";
import { claimLoginEmail } from "@/backend/tenancy/directory";
import bcrypt from "bcryptjs";
import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { prisma } from "@/backend/prisma";
import { getCurrentGym } from "@/backend/gym";
import {
  AuthorizationError,
  getStaffContext,
  hasBranchAccess,
  requireCapability,
  ROLE_PERMISSIONS_SETTING,
  type StaffContext,
} from "@/backend/auth-guard";
import { assignableRoles, can, canManageRole, CONFIGURABLE_ROLE_CAPABILITIES, homePathFor, isRole, parseRolePermissionOverrides, type Capability } from "@/shared/permissions";
import { writeAudit } from "@/backend/audit";
import { createSession } from "@/backend/session";
import { getGymSubscriptionLifecycle, QuotaExceededError } from "@/backend/entitlements";
import { assertStaffChangeWithinQuota } from "@/backend/staff-quota";

export interface StaffFormState {
  ok?: boolean;
  error?: string;
  message?: string;
  /** Shown once to the manager; never stored in plain text. */
  tempPassword?: string;
  email?: string;
}

const BCRYPT_ROUNDS = 12;
const MIN_PASSWORD_LENGTH = 10;
// No look-alike characters (0/O, 1/l/I) so a temp password can be read out loud.
const TEMP_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";

function tempPassword(length = 12): string {
  return Array.from({ length }, () => TEMP_ALPHABET[randomInt(TEMP_ALPHABET.length)]).join("");
}

function text(fd: FormData, key: string): string {
  const v = fd.get(key);
  return typeof v === "string" ? v.trim() : "";
}

async function audit(ctx: StaffContext, gymId: string, action: string, details: Record<string, unknown>) {
  await writeAudit(prisma, {
    gymId,
    action,
    actor: { userId: ctx.userId, role: ctx.role },
    entity: "User",
    entityId: typeof details.staffId === "string" ? details.staffId : ctx.userId,
    details,
  });
}

/**
 * Every refused attempt to widen access (a role above the actor's, someone at or above
 * them, another branch, a capability that is not grantable) is recorded in the acting
 * branch's audit trail under the same action the Settings feature gate uses.
 * Logging must never turn a refusal into a success, so its own failure is only logged.
 */
async function recordEscalationAttempt(ctx: StaffContext, details: Record<string, unknown>) {
  try {
    await writeAudit(prisma, {
      gymId: ctx.activeGymId,
      action: "UNAUTHORIZED_FEATURE_TOGGLE_ATTEMPT",
      actor: { userId: ctx.userId, role: ctx.role },
      entity: "User",
      entityId: typeof details.targetUserId === "string" ? details.targetUserId : ctx.userId,
      details,
    });
  } catch (err) {
    log.error("actions.staff", "could not record escalation attempt", err);
  }
}

/** Short, bounded copy of untrusted input for the audit details. */
function clip(value: unknown): string {
  return String(value ?? "").slice(0, 60);
}

/**
 * Loads a staff member the actor is allowed to manage: not themselves, a role
 * strictly below their own, and within a branch they can access.
 */
async function manageableTarget(ctx: StaffContext, userId: string, operation: string) {
  const target = await prisma.user.findUnique({
    where: { id: clip(userId) },
    select: { id: true, name: true, email: true, role: true, gymId: true, trainerId: true, isActive: true, leftOn: true },
  });
  if (!target) throw new AuthorizationError("Staff member not found.");
  // Another branch first, answered exactly like an unknown id: nothing about a foreign
  // user (role, branch, existence) reaches the caller or this branch's audit trail.
  if (!(await hasBranchAccess(ctx, target.gymId))) {
    await recordEscalationAttempt(ctx, { kind: "staff_target", operation, reason: "other_branch" });
    throw new AuthorizationError("Staff member not found.");
  }
  const refuse = async (reason: string, message: string): Promise<never> => {
    await recordEscalationAttempt(ctx, { kind: "staff_target", operation, reason, targetUserId: target.id, targetRole: target.role });
    throw new AuthorizationError(message);
  };
  if (target.id === ctx.userId) return refuse("self", "You cannot change your own account here.");
  if (!canManageRole(ctx.role, target.role)) return refuse("role_not_below_actor", "You cannot manage a user with this role.");
  return target;
}

async function validTrainerLink(gymId: string, trainerId: string, exceptUserId?: string): Promise<string | null> {
  const trainer = await prisma.trainer.findFirst({
    where: { id: trainerId, gymId },
    select: { id: true, user: { select: { id: true } } },
  });
  if (!trainer) return "Selected trainer profile not found in this branch.";
  if (trainer.user && trainer.user.id !== exceptUserId) return "That trainer profile is already linked to another login.";
  return null;
}

function failure(err: unknown): StaffFormState {
  if (err instanceof AuthorizationError) return { error: err.message };
  if (err instanceof QuotaExceededError) return { error: err.message };
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
    return { error: "A login with this email (or trainer profile) already exists." };
  }
  log.error("actions.staff", "action failed", err);
  return { error: "Something went wrong. Please try again." };
}

function revalidateStaff() {
  revalidatePath("/staff");
}

// ─── Create ─────────────────────────────────────────────────

const createSchema = z.strictObject({
  name: z.string().min(2, "Enter the staff member's name").max(80),
  email: z.email("Enter a valid email").max(120),
  role: z.string(),
  trainerId: z.string().max(60),
});

export async function createStaff(_prev: StaffFormState, fd: FormData): Promise<StaffFormState> {
  try {
    const ctx = await requireCapability("staff.manage");
    const gym = await getCurrentGym(); // the branch currently being managed
    const parsed = createSchema.safeParse({
      name: text(fd, "name"),
      email: text(fd, "email").toLowerCase(),
      role: text(fd, "role"),
      trainerId: text(fd, "trainerId"),
    });
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid details" };
    const { name, email, role, trainerId } = parsed.data;

    if (!isRole(role) || !assignableRoles(ctx.role).includes(role)) {
      await recordEscalationAttempt(ctx, { kind: "grant_role", operation: "createStaff", attemptedRole: clip(role) });
      return { error: "You cannot grant that role." };
    }
    if (role === "CHAIN_OWNER" && !gym.organizationId) {
      return { error: "Chain owners need a branch that belongs to a gym chain." };
    }
    if (role === "TRAINER" && trainerId) {
      const problem = await validTrainerLink(gym.id, trainerId);
      if (problem) return { error: problem };
    }

    const password = tempPassword();
    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    const release = await claimLoginEmail(email).catch(() => null);
    if (!release) return { error: "That email is already in use." };
    await prisma.$transaction(async (tx) => {
      await assertStaffChangeWithinQuota(tx, { gymId: gym.id, role, willBeActive: true });
      const created = await tx.user.create({
        data: { name, email, role, gymId: gym.id, organizationId: gym.organizationId, trainerId: role === "TRAINER" && trainerId ? trainerId : null, password: passwordHash, mustChangePassword: true },
        select: { id: true },
      });
      await writeAudit(tx, { gymId: gym.id, action: "STAFF_CREATED", actor: { userId: ctx.userId, role: ctx.role }, entity: "User", entityId: created.id, details: { staffId: created.id, email, role, gymId: gym.id } });
    }).catch(async (err) => { await release(); throw err; });
    revalidateStaff();
    return { ok: true, message: `${name} can now sign in.`, tempPassword: password, email };
  } catch (err) {
    return failure(err);
  }
}

// ─── Update role / trainer link ─────────────────────────────

export async function updateStaff(userId: string, _prev: StaffFormState, fd: FormData): Promise<StaffFormState> {
  try {
    const ctx = await requireCapability("staff.manage");
    const target = await manageableTarget(ctx, userId, "updateStaff");
    const role = text(fd, "role");
    const trainerId = text(fd, "trainerId");
    if (!isRole(role) || !assignableRoles(ctx.role).includes(role)) {
      await recordEscalationAttempt(ctx, { kind: "grant_role", operation: "updateStaff", targetUserId: target.id, attemptedRole: clip(role) });
      return { error: "You cannot grant that role." };
    }

    let nextTrainerId: string | null = null;
    if (role === "TRAINER" && trainerId) {
      const problem = await validTrainerLink(target.gymId, trainerId, target.id);
      if (problem) return { error: problem };
      nextTrainerId = trainerId;
    }
    if (role === "CHAIN_OWNER") {
      const gym = await prisma.gym.findUnique({ where: { id: target.gymId }, select: { organizationId: true } });
      if (!gym?.organizationId) return { error: "Chain owners need a branch that belongs to a gym chain." };
    }

    // A role change revokes the target's existing sessions.
    await prisma.$transaction(async (tx) => {
      await assertStaffChangeWithinQuota(tx, { gymId: target.gymId, previousRole: target.role, role, wasActive: target.isActive, willBeActive: true });
      await tx.user.update({ where: { id: target.id }, data: { role, trainerId: nextTrainerId, ...(role !== target.role ? { sessionVersion: { increment: 1 } } : {}) } });
      await writeAudit(tx, { gymId: target.gymId, action: "STAFF_ROLE_CHANGED", actor: { userId: ctx.userId, role: ctx.role }, entity: "User", entityId: target.id, details: { staffId: target.id, from: target.role, to: role, trainerId: nextTrainerId } });
    });
    revalidateStaff();
    return { ok: true, message: `${target.name} updated.` };
  } catch (err) {
    return failure(err);
  }
}

// ─── Password reset / activation ────────────────────────────

export async function resetStaffPassword(userId: string): Promise<StaffFormState> {
  try {
    const ctx = await requireCapability("staff.manage");
    const target = await manageableTarget(ctx, userId, "resetStaffPassword");
    const password = tempPassword();
    await prisma.user.update({
      where: { id: target.id },
      // Reset signs the target out everywhere (e.g. after a suspected compromise).
      data: { password: await bcrypt.hash(password, BCRYPT_ROUNDS), mustChangePassword: true, sessionVersion: { increment: 1 } },
    });
    await resetRateLimit(`login:email:${target.email}`);
    await audit(ctx, target.gymId, "STAFF_PASSWORD_RESET", { staffId: target.id });
    revalidateStaff();
    return { ok: true, message: `Temporary password for ${target.name}.`, tempPassword: password, email: target.email };
  } catch (err) {
    return failure(err);
  }
}

export async function setStaffActive(userId: string, active: boolean): Promise<StaffFormState> {
  try {
    const ctx = await requireCapability("staff.manage");
    if (typeof active !== "boolean") return { error: "Invalid request." };
    const target = await manageableTarget(ctx, userId, active ? "reactivateStaff" : "deactivateStaff");
    await prisma.$transaction(async (tx) => {
      await assertStaffChangeWithinQuota(tx, { gymId: target.gymId, role: target.role, wasActive: target.isActive, willBeActive: active });
      await tx.user.update({ where: { id: target.id }, data: {
        isActive: active, sessionVersion: { increment: 1 },
        // Pay stops after the day they are switched off; coming back later starts a new joining date.
        ...(active ? (target.isActive ? {} : rejoinDates(target.leftOn)) : { leftOn: new Date() }),
      } });
      await writeAudit(tx, { gymId: target.gymId, action: active ? "STAFF_REACTIVATED" : "STAFF_DEACTIVATED", actor: { userId: ctx.userId, role: ctx.role }, entity: "User", entityId: target.id, details: { staffId: target.id } });
    });
    revalidateStaff();
    return { ok: true, message: `${target.name} ${active ? "reactivated" : "deactivated — signed out everywhere"}.` };
  } catch (err) {
    return failure(err);
  }
}

// ─── Own password ───────────────────────────────────────────

export interface PasswordChangeState {
  error?: string;
}

export async function changeOwnPassword(_prev: PasswordChangeState, fd: FormData): Promise<PasswordChangeState> {
  const ctx = await getStaffContext();
  if (!ctx) redirect("/logout");
  const lifecycle = await getGymSubscriptionLifecycle(ctx.activeGymId);
  if (lifecycle.status === "SUSPENDED" || lifecycle.status === "NOT_FOUND") redirect("/subscription-paused");

  const current = String(fd.get("current") ?? "");
  const next = String(fd.get("next") ?? "");
  const confirm = String(fd.get("confirm") ?? "");
  if (next.length < MIN_PASSWORD_LENGTH) return { error: `Use at least ${MIN_PASSWORD_LENGTH} characters.` };
  if (next !== confirm) return { error: "The new passwords do not match." };
  if (next === current) return { error: "Choose a password different from the current one." };

  const user = await prisma.user.findUnique({ where: { id: ctx.userId }, select: { password: true } });
  if (!user || !(await bcrypt.compare(current, user.password))) return { error: "Your current password is incorrect." };

  // Bump the session version: every other device signed in as this user is
  // signed out; this device gets a fresh session below.
  const updated = await prisma.user.update({
    where: { id: ctx.userId },
    data: { password: await bcrypt.hash(next, BCRYPT_ROUNDS), mustChangePassword: false, sessionVersion: { increment: 1 } },
    select: { role: true, sessionVersion: true },
  });
  await createSession(ctx.userId, updated.role, updated.sessionVersion);
  await audit(ctx, ctx.homeGymId, "STAFF_PASSWORD_CHANGED", { staffId: ctx.userId });
  redirect(homePathFor(ctx.role));
}

/**
 * Gym admin (staff.manage) decides what employees may do. Only capabilities listed in
 * CONFIGURABLE_ROLE_CAPABILITIES can change, and only for roles below the admin, so this
 * can never grant settings, staff, branch or HQ access. Effective immediately (the
 * staff context re-reads it on every request).
 */
export async function saveRolePermissions(role: string, values: Record<string, boolean>): Promise<StaffFormState> {
  try {
    const ctx = await requireCapability("staff.manage");
    // A forged call can send anything here; every way of reaching past the switch list
    // (a role at or above the admin, an admin-only capability, one the admin lacks) is refused and logged.
    const refuse = async (reason: string, attempted?: string[]): Promise<never> => {
      await recordEscalationAttempt(ctx, { kind: "role_permissions", reason, role: clip(role), ...(attempted ? { attempted } : {}) });
      throw new AuthorizationError();
    };
    if (!isRole(role) || !CONFIGURABLE_ROLE_CAPABILITIES[role] || !canManageRole(ctx.role, role)) return await refuse("role_not_configurable");
    const allowed = CONFIGURABLE_ROLE_CAPABILITIES[role]!;
    if (!values || typeof values !== "object" || Array.isArray(values)) throw new AuthorizationError("Choose on or off for every permission.");
    const configurable = new Set<string>(allowed.map(({ capability }) => capability));
    const outside = Object.keys(values).filter((key) => !configurable.has(key));
    if (outside.length) await refuse("capability_not_configurable", outside.slice(0, 20).map(clip));
    const next: Partial<Record<Capability, boolean>> = {};
    for (const { capability } of allowed) {
      const value = values[capability];
      if (typeof value !== "boolean") throw new AuthorizationError("Choose on or off for every permission.");
      // An admin can only hand out access they hold themselves.
      if (value && !can(ctx, capability)) await refuse("capability_not_held", [capability]);
      next[capability] = value;
    }
    const gymId = ctx.activeGymId;
    await prisma.$transaction(async (tx) => {
      const row = await tx.setting.findUnique({ where: { gymId_key: { gymId, key: ROLE_PERMISSIONS_SETTING } }, select: { value: true } });
      const before = parseRolePermissionOverrides(row?.value);
      const after = { ...before, [role]: next };
      await tx.setting.upsert({
        where: { gymId_key: { gymId, key: ROLE_PERMISSIONS_SETTING } },
        create: { gymId, key: ROLE_PERMISSIONS_SETTING, value: JSON.stringify(after), description: "Employee access chosen by the gym admin" },
        update: { value: JSON.stringify(after) },
      });
      await writeAudit(tx, { gymId, action: "STAFF_ROLE_PERMISSIONS_CHANGED", actor: { userId: ctx.userId, role: ctx.role }, entity: "Setting", entityId: ROLE_PERMISSIONS_SETTING, before: before[role] ?? {}, after: { role, ...next } });
    });
    revalidateStaff();
    return { ok: true, message: "Employee access saved. It applies on their next click." };
  } catch (err) {
    return failure(err);
  }
}
