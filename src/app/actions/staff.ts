"use server";
import { log } from "@/lib/logger";

import { randomInt } from "node:crypto";
import bcrypt from "bcryptjs";
import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCurrentGym } from "@/lib/gym";
import {
  AuthorizationError,
  getStaffContext,
  hasBranchAccess,
  requireCapability,
  type StaffContext,
} from "@/lib/auth-guard";
import { assignableRoles, canManageRole, homePathFor, isRole } from "@/lib/permissions";
import { writeAudit } from "@/lib/audit";
import { createSession } from "@/lib/session";
import { assertStaffQuota, getGymSubscriptionLifecycle, QuotaExceededError } from "@/lib/entitlements";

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
 * Loads a staff member the actor is allowed to manage: not themselves, a role
 * strictly below their own, and within a branch they can access.
 */
async function manageableTarget(ctx: StaffContext, userId: string) {
  const target = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, name: true, email: true, role: true, gymId: true, trainerId: true, isActive: true },
  });
  if (!target) throw new AuthorizationError("Staff member not found.");
  if (target.id === ctx.userId) throw new AuthorizationError("You cannot change your own account here.");
  if (!canManageRole(ctx.role, target.role)) throw new AuthorizationError("You cannot manage a user with this role.");
  if (!(await hasBranchAccess(ctx, target.gymId))) throw new AuthorizationError("That staff member belongs to another branch.");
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

function countsTowardStaffQuota(role: string): boolean {
  return role === "BRANCH_MANAGER" || role === "FRONT_DESK" || role === "TRAINER";
}

// ─── Create ─────────────────────────────────────────────────

const createSchema = z.object({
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
    const user = await prisma.$transaction(async (tx) => {
      if (countsTowardStaffQuota(role)) await assertStaffQuota(gym.id, 1, tx);
      const created = await tx.user.create({
        data: { name, email, role, gymId: gym.id, organizationId: gym.organizationId, trainerId: role === "TRAINER" && trainerId ? trainerId : null, password: passwordHash, mustChangePassword: true },
        select: { id: true },
      });
      await writeAudit(tx, { gymId: gym.id, action: "STAFF_CREATED", actor: { userId: ctx.userId, role: ctx.role }, entity: "User", entityId: created.id, details: { staffId: created.id, email, role, gymId: gym.id } });
      return created;
    });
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
    const target = await manageableTarget(ctx, userId);
    const role = text(fd, "role");
    const trainerId = text(fd, "trainerId");
    if (!isRole(role) || !assignableRoles(ctx.role).includes(role)) return { error: "You cannot grant that role." };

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
      if (!countsTowardStaffQuota(target.role) && countsTowardStaffQuota(role) && target.isActive) await assertStaffQuota(target.gymId, 1, tx);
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
    const target = await manageableTarget(ctx, userId);
    const password = tempPassword();
    await prisma.user.update({
      where: { id: target.id },
      // Reset signs the target out everywhere (e.g. after a suspected compromise).
      data: { password: await bcrypt.hash(password, BCRYPT_ROUNDS), mustChangePassword: true, sessionVersion: { increment: 1 } },
    });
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
    const target = await manageableTarget(ctx, userId);
    await prisma.$transaction(async (tx) => {
      if (active && !target.isActive && countsTowardStaffQuota(target.role)) await assertStaffQuota(target.gymId, 1, tx);
      await tx.user.update({ where: { id: target.id }, data: { isActive: active, sessionVersion: { increment: 1 } } });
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
  if (lifecycle.status === "SUSPENDED" || lifecycle.status === "NOT_FOUND") return { error: "SUBSCRIPTION_SUSPENDED" };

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
