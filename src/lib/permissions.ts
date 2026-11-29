// Pure, client-safe role → capability map. Server guards (auth-guard.ts) and
// UI masking (sidebar, dashboards) both read from here, so they never drift.

export const ROLES = ["SUPER_ADMIN", "CHAIN_OWNER", "BRANCH_MANAGER", "FRONT_DESK", "TRAINER"] as const;
export type RoleValue = (typeof ROLES)[number];

export const ROLE_LABELS: Record<RoleValue, string> = {
  SUPER_ADMIN: "Platform admin",
  CHAIN_OWNER: "Chain owner",
  BRANCH_MANAGER: "Branch manager",
  FRONT_DESK: "Front desk",
  TRAINER: "Trainer",
};

export type Capability =
  | "desk.operate" // attendance, members, renewals, payments, leads, kiosk
  | "pt.sell" // assign PT packages
  | "pt.punch" // log / undo PT sessions (trainers: own clients only)
  | "pt.manage" // add/deactivate trainers, cancel packages
  | "finance.view" // P&L, revenue reports, collection totals
  | "payroll.view" // trainer salary sheet
  | "settings.manage" // gym profile, GST, UPI, plans, admission fee
  | "devices.manage" // biometric devices, device keys
  | "branch.switch" // change active branch context
  | "hq.view" // chain-wide HQ dashboard
  | "staff.manage"; // create staff logins, assign roles, reset passwords

const MANAGER: Capability[] = [
  "desk.operate",
  "pt.sell",
  "pt.punch",
  "pt.manage",
  "finance.view",
  "payroll.view",
  "settings.manage",
  "devices.manage",
  "staff.manage",
];

const CAPABILITIES: Record<RoleValue, ReadonlySet<Capability>> = {
  SUPER_ADMIN: new Set<Capability>([...MANAGER, "branch.switch"]),
  CHAIN_OWNER: new Set<Capability>([...MANAGER, "branch.switch", "hq.view"]),
  BRANCH_MANAGER: new Set<Capability>(MANAGER),
  FRONT_DESK: new Set<Capability>(["desk.operate", "pt.sell", "pt.punch"]),
  TRAINER: new Set<Capability>(["pt.punch"]),
};

export function isRole(v: unknown): v is RoleValue {
  return typeof v === "string" && (ROLES as readonly string[]).includes(v);
}

export function can(role: RoleValue, capability: Capability): boolean {
  return CAPABILITIES[role].has(capability);
}

/** Roles holding a capability — handy for requireRole(). */
export function rolesWith(capability: Capability): RoleValue[] {
  return ROLES.filter((r) => CAPABILITIES[r].has(capability));
}

/**
 * Roles an actor may grant. Nobody can grant a role at or above their own,
 * so staff management can never be used to escalate privileges.
 */
export function assignableRoles(actor: RoleValue): RoleValue[] {
  switch (actor) {
    case "SUPER_ADMIN":
      return ["CHAIN_OWNER", "BRANCH_MANAGER", "FRONT_DESK", "TRAINER"];
    case "CHAIN_OWNER":
      return ["BRANCH_MANAGER", "FRONT_DESK", "TRAINER"];
    case "BRANCH_MANAGER":
      return ["FRONT_DESK", "TRAINER"];
    default:
      return [];
  }
}

/** Whether `actor` may edit an existing user holding `targetRole` (never themselves). */
export function canManageRole(actor: RoleValue, targetRole: RoleValue): boolean {
  return assignableRoles(actor).includes(targetRole);
}

/** Where each role lands after sign-in. */
export function homePathFor(role: RoleValue): string {
  if (role === "TRAINER") return "/trainer-portal";
  if (role === "CHAIN_OWNER") return "/hq";
  return "/";
}
