import { cache } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { NextResponse } from "next/server";
import { prisma } from "@/backend/prisma";
import { verifySession } from "@/backend/session";
import { can, homePathFor, parseRolePermissionOverrides, resolveCapabilities, type Capability, type CapabilitySubject, type RoleValue } from "@/shared/permissions";
import { getGymSubscriptionLifecycle } from "@/backend/entitlements";
import { requireFeatureForPage } from "@/backend/feature-flags";
import type { FeatureFlag } from "@/shared/plan-catalog";

const PAGE_FEATURES: Array<{ prefix: string; feature: FeatureFlag }> = [
  { prefix: "/hq", feature: "multi_branch_hq" }, { prefix: "/leads", feature: "leads_board" },
  { prefix: "/retention", feature: "retention_radar" }, { prefix: "/cash-close", feature: "cash_drawer_close" },
  { prefix: "/audit-log", feature: "audit_log_viewer" }, { prefix: "/reports/profit-loss", feature: "profit_loss_erp" },
  { prefix: "/reports/trainers", feature: "trainer_payroll" }, { prefix: "/marketing/instagram", feature: "instagram_roi" },
  { prefix: "/trainers", feature: "trainer_payroll" },
  { prefix: "/pos", feature: "micro_pos" }, { prefix: "/settings/slots", feature: "slot_booking" },
];

/** Cookie holding a chain owner's / platform admin's selected branch. */
export const ACTIVE_GYM_COOKIE = "active_gym";

export class AuthorizationError extends Error {
  constructor(message = "You do not have permission to do that.") {
    super(message);
    this.name = "AuthorizationError";
  }
}

export class SubscriptionSuspendedError extends AuthorizationError {
  constructor() { super("SUBSCRIPTION_SUSPENDED"); this.name = "SubscriptionSuspendedError"; }
}

async function assertSubscriptionUsable(gymId: string): Promise<void> {
  const { status } = await getGymSubscriptionLifecycle(gymId);
  if (status === "SUSPENDED" || status === "NOT_FOUND") throw new SubscriptionSuspendedError();
}

export interface StaffContext {
  userId: string;
  name: string;
  role: RoleValue;
  /** The branch the user belongs to. */
  homeGymId: string;
  /** The branch currently being viewed/acted on (differs only after a branch switch). */
  activeGymId: string;
  organizationId: string | null;
  /** Set for TRAINER logins. */
  trainerId: string | null;
  /** New account / admin reset: must choose a new password before using the app. */
  mustChangePassword: boolean;
  isDemoPreview: boolean;
  /** Effective capabilities: role defaults plus the gym admin's employee-access settings. */
  capabilities: Capability[];
}

/** Settings key holding a gym's employee-access overrides (JSON, see permissions.ts). */
export const ROLE_PERMISSIONS_SETTING = "role_permissions";

async function loadCapabilities(role: RoleValue, gymId: string): Promise<Capability[]> {
  if (role !== "FRONT_DESK" && role !== "TRAINER") return resolveCapabilities(role, null);
  const row = await prisma.setting.findUnique({ where: { gymId_key: { gymId, key: ROLE_PERMISSIONS_SETTING } }, select: { value: true } });
  return resolveCapabilities(role, parseRolePermissionOverrides(row?.value));
}

/**
 * Resolves the signed-in staff member from the database on every request —
 * role and branch are never trusted from the (up to 24h old) session token,
 * so demotions and branch moves take effect immediately.
 * Returns null when there is no valid session or the user no longer exists.
 */
export const getStaffContext = cache(async (): Promise<StaffContext | null> => {
  const session = await verifySession();
  if (!session) return null;
  const user = await prisma.user.findUnique({
    where: { id: session.userId },
    select: {
      id: true,
      name: true,
      role: true,
      gymId: true,
      organizationId: true,
      trainerId: true,
      isActive: true,
      mustChangePassword: true,
      sessionVersion: true,
    },
  });
  // Deactivated staff lose access immediately, even with a still-valid cookie.
  if (!user || !user.isActive) return null;
  if (session.isDemoPreview) {
    const demoGym = await prisma.gym.findUnique({ where: { id: user.gymId }, select: { isDemo: true } });
    if (!demoGym?.isDemo || !["BRANCH_MANAGER", "FRONT_DESK", "TRAINER"].includes(user.role)) return null;
  }
  // Password change/reset or role change bumps sessionVersion: older tokens are revoked.
  if (session.sv !== user.sessionVersion) return null;

  let activeGymId = user.gymId;
  if (user.role === "SUPER_ADMIN" || user.role === "CHAIN_OWNER") {
    const requested = (await cookies()).get(ACTIVE_GYM_COOKIE)?.value;
    if (requested && requested !== user.gymId) {
      const gym = await prisma.gym.findUnique({ where: { id: requested }, select: { id: true, organizationId: true, isActive: true } });
      const allowed =
        gym &&
        gym.isActive &&
        (user.role === "SUPER_ADMIN" || (user.organizationId !== null && gym.organizationId === user.organizationId));
      if (allowed) activeGymId = gym.id;
    }
  }

  return {
    userId: user.id,
    name: user.name,
    role: user.role,
    homeGymId: user.gymId,
    activeGymId,
    organizationId: user.organizationId,
    trainerId: user.trainerId,
    mustChangePassword: user.mustChangePassword,
    isDemoPreview: session.isDemoPreview === true,
    capabilities: await loadCapabilities(user.role, activeGymId),
  };
});

/**
 * For server actions: throws when signed out, or while the user still holds a
 * temporary password (they may only call changeOwnPassword until they pick one).
 */
export async function requireStaff(): Promise<StaffContext> {
  const ctx = await getStaffContext();
  if (!ctx) throw new AuthorizationError("Unauthorized");
  await assertSubscriptionUsable(ctx.activeGymId);
  if (ctx.mustChangePassword) throw new AuthorizationError("Choose a new password before continuing.");
  return ctx;
}

/** Server actions: throws AuthorizationError unless the user has one of `allowedRoles`. */
export async function requireRole(allowedRoles: readonly RoleValue[]): Promise<StaffContext> {
  const ctx = await requireStaff();
  if (!allowedRoles.includes(ctx.role)) throw new AuthorizationError();
  return ctx;
}

/** Server actions: capability-based variant of requireRole. */
export async function requireCapability(capability: Capability): Promise<StaffContext> {
  const ctx = await requireStaff();
  if (!can(ctx, capability)) throw new AuthorizationError();
  return ctx;
}

/** Shared route-boundary response used by finance-only CSV/import handlers. */
export function capabilityDeniedResponse(subject: CapabilitySubject, capability: Capability): NextResponse | null {
  return can(subject, capability) ? null : NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403 });
}

/** True when the user may read/write data of `gymId`. */
export async function hasBranchAccess(ctx: StaffContext, gymId: string): Promise<boolean> {
  if (ctx.role === "SUPER_ADMIN") return true;
  if (ctx.role === "CHAIN_OWNER" && ctx.organizationId) {
    const gym = await prisma.gym.findUnique({ where: { id: gymId }, select: { organizationId: true } });
    return gym?.organizationId === ctx.organizationId;
  }
  return gymId === ctx.homeGymId;
}

/** Ensures managers / front desk / trainers can never touch another branch. */
export async function requireBranchAccess(gymId: string): Promise<StaffContext> {
  const ctx = await requireStaff();
  if (!(await hasBranchAccess(ctx, gymId))) throw new AuthorizationError("You do not have access to that branch.");
  return ctx;
}

/**
 * Pages: redirect instead of throwing. Signed-out (or deleted) users go to
 * /logout (clears the stale cookie); users lacking the capability go to
 * their own home screen.
 */
export async function requirePageCapability(capability?: Capability): Promise<StaffContext> {
  const ctx = await getStaffContext();
  if (!ctx) redirect("/logout");
  const subscription = await getGymSubscriptionLifecycle(ctx.activeGymId);
  if (subscription.status === "SUSPENDED" || subscription.status === "NOT_FOUND") redirect("/subscription-paused");
  // A temporary password is dealt with first: nothing else (not even an upgrade prompt) until it is changed.
  if (ctx.mustChangePassword) redirect("/account/password");
  const pathname = (await headers()).get("x-app-pathname") ?? "";
  const pathFeature = PAGE_FEATURES.find(({ prefix }) => pathname === prefix || pathname.startsWith(`${prefix}/`));
  if (pathFeature) await requireFeatureForPage(ctx.activeGymId, pathFeature.feature);
  if (capability && !can(ctx, capability)) redirect(homePathFor(ctx.role));
  return ctx;
}

/**
 * Route Handlers: resolves the staff context or returns the JSON error
 * response to send (401 signed out, 403 temp password / missing capability).
 */
export async function staffForRoute(
  capability: Capability,
): Promise<{ ok: true; ctx: StaffContext } | { ok: false; response: NextResponse }> {
  const ctx = await getStaffContext();
  if (!ctx) return { ok: false, response: NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 }) };
  const subscription = await getGymSubscriptionLifecycle(ctx.activeGymId);
  if (subscription.status === "SUSPENDED" || subscription.status === "NOT_FOUND") return { ok: false, response: NextResponse.json({ ok: false, error: "SUBSCRIPTION_SUSPENDED" }, { status: 403, headers: { "Cache-Control": "no-store" } }) };
  if (ctx.mustChangePassword) {
    return { ok: false, response: NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403 }) };
  }
  const denied = capabilityDeniedResponse(ctx, capability);
  if (denied) return { ok: false, response: denied };
  return { ok: true, ctx };
}
