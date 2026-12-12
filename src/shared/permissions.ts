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
  | "staff.manage" // create staff logins, assign roles, reset passwords
  | "phones.view"; // see full member phone numbers even when anti-poaching masking is on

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
  "phones.view",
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

/** A role, or a signed-in staff context whose gym may have customised the role's access. */
export type CapabilitySubject = RoleValue | { role: RoleValue; capabilities?: readonly Capability[] };

export function can(subject: CapabilitySubject, capability: Capability): boolean {
  if (typeof subject === "string") return CAPABILITIES[subject].has(capability);
  if (subject.capabilities) return subject.capabilities.includes(capability);
  return CAPABILITIES[subject.role].has(capability);
}

/**
 * Employee access a gym admin (staff.manage) may switch on or off per role.
 * Anything that could escalate privilege (settings, staff, branches, HQ) is never listed.
 */
export const CONFIGURABLE_ROLE_CAPABILITIES: Partial<Record<RoleValue, ReadonlyArray<{ capability: Capability; label: string; help: string }>>> = {
  FRONT_DESK: [
    { capability: "pt.sell", label: "Sell PT packages", help: "Assign personal-training packages to members." },
    { capability: "pt.punch", label: "Log PT sessions", help: "Mark personal-training sessions as done." },
    { capability: "finance.view", label: "Money & reports", help: "Revenue totals, reports, voiding payments, freezing memberships, member import/export." },
    { capability: "pt.manage", label: "Manage trainers", help: "Add or deactivate trainers and cancel PT packages." },
    { capability: "payroll.view", label: "Payroll (view)", help: "See trainer and staff salaries. Only managers can pay or change them." },
    { capability: "devices.manage", label: "Biometric devices", help: "Add devices and rotate device keys." },
    { capability: "phones.view", label: "See full phone numbers", help: "Bypass anti-poaching phone masking." },
  ],
  TRAINER: [
    { capability: "phones.view", label: "See full phone numbers", help: "Bypass anti-poaching phone masking in the trainer portal." },
  ],
};

export type RolePermissionOverrides = Partial<Record<RoleValue, Partial<Record<Capability, boolean>>>>;

/** Pure: default role capabilities with the gym's allowed overrides applied. */
export function resolveCapabilities(role: RoleValue, overrides: RolePermissionOverrides | null | undefined): Capability[] {
  const result = new Set(CAPABILITIES[role]);
  const configurable = CONFIGURABLE_ROLE_CAPABILITIES[role] ?? [];
  const forRole = overrides?.[role] ?? {};
  for (const { capability } of configurable) {
    const value = forRole[capability];
    if (value === true) result.add(capability);
    else if (value === false) result.delete(capability);
  }
  return [...result];
}

/** Parses the stored JSON, dropping anything that is not a configurable capability of that role. */
export function parseRolePermissionOverrides(raw: string | null | undefined): RolePermissionOverrides {
  if (!raw) return {};
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return {}; }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  const out: RolePermissionOverrides = {};
  for (const [role, entries] of Object.entries(CONFIGURABLE_ROLE_CAPABILITIES) as Array<[RoleValue, ReadonlyArray<{ capability: Capability }>]>) {
    const value = (parsed as Record<string, unknown>)[role];
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const roleOut: Partial<Record<Capability, boolean>> = {};
    for (const { capability } of entries) {
      const flag = (value as Record<string, unknown>)[capability];
      if (typeof flag === "boolean") roleOut[capability] = flag;
    }
    out[role] = roleOut;
  }
  return out;
}

export function defaultRoleHas(role: RoleValue, capability: Capability): boolean {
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
