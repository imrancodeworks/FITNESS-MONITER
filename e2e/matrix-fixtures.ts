import { expect, type Page } from "@playwright/test";
import { PrismaClient, type PlanTier, type Prisma, type SubscriptionStatus } from "@prisma/client";
import { DEMO_E2E_ADMIN_EMAIL, DEMO_E2E_ADMIN_PASSWORD, DEMO_E2E_TOTP_SECRET } from "./demo-admin";
import { generateTotpCode } from "../src/backend/totp";
import { signExpiring } from "../src/backend/signing";

/** The seeded Koramangala branch every staff fixture belongs to (prisma/seed.js). */
export const MATRIX_GYM_ID = "default-gym";
export const TIERS: PlanTier[] = ["STARTER", "GROWTH_PRO", "ENTERPRISE"];
export const TIER_LABEL: Record<PlanTier, string> = { STARTER: "Starter", GROWTH_PRO: "Growth Pro", ENTERPRISE: "Enterprise" };

export const STAFF = {
  CHAIN_OWNER: "admin@fitnessmonitoring.com",
  BRANCH_MANAGER: "manager.kny@aimrix.demo",
  FRONT_DESK: "desk.kny@aimrix.demo",
  TRAINER: "trainer.arjun@aimrix.demo",
} as const;
export type StaffRole = keyof typeof STAFF;
export const DEMO_PASSWORD = "password123";

/**
 * Independent oracle (deliberately NOT derived from plan-catalog.ts, so a wrong
 * catalogue change fails here): which sidebar modules each plan unlocks.
 */
export const PLAN_UNLOCKS: Record<PlanTier, string[]> = {
  STARTER: ["leads_board"],
  GROWTH_PRO: ["leads_board", "retention_radar", "instagram_roi", "cash_drawer_close", "audit_log_viewer", "profit_loss_erp", "micro_pos"],
  ENTERPRISE: ["leads_board", "retention_radar", "instagram_roi", "cash_drawer_close", "audit_log_viewer", "profit_loss_erp", "micro_pos", "multi_branch_hq", "trainer_payroll"],
};
/** Cheapest plan that includes each gated module, as the lock badge should say. */
export const UPGRADE_TO: Record<string, PlanTier> = {
  leads_board: "STARTER", retention_radar: "GROWTH_PRO", instagram_roi: "GROWTH_PRO", cash_drawer_close: "GROWTH_PRO", audit_log_viewer: "GROWTH_PRO",
  profit_loss_erp: "GROWTH_PRO", micro_pos: "GROWTH_PRO", multi_branch_hq: "ENTERPRISE", trainer_payroll: "ENTERPRISE",
};

/** Sidebar entries: link text, path, required capability holders, gating module. */
export const NAV: Array<{ name: string; href: string; roles: StaffRole[] | "all"; feature?: string }> = [
  { name: "Chain HQ", href: "/hq", roles: ["CHAIN_OWNER"], feature: "multi_branch_hq" },
  { name: "Dashboard", href: "/", roles: "all" },
  { name: "All Members", href: "/members", roles: "all" },
  { name: "Retention Hub", href: "/retention", roles: ["CHAIN_OWNER", "BRANCH_MANAGER", "FRONT_DESK"], feature: "retention_radar" },
  { name: "Leads CRM", href: "/leads", roles: "all", feature: "leads_board" },
  { name: "Instagram ROI", href: "/marketing/instagram", roles: ["CHAIN_OWNER", "BRANCH_MANAGER", "FRONT_DESK"], feature: "instagram_roi" },
  { name: "Trainers & PT", href: "/trainers", roles: "all", feature: "trainer_payroll" },
  { name: "Shift Cash Close", href: "/cash-close", roles: ["CHAIN_OWNER", "BRANCH_MANAGER", "FRONT_DESK"], feature: "cash_drawer_close" },
  { name: "Counter POS", href: "/pos", roles: ["CHAIN_OWNER", "BRANCH_MANAGER", "FRONT_DESK"], feature: "micro_pos" },
  { name: "Reports & Analytics", href: "/reports", roles: ["CHAIN_OWNER", "BRANCH_MANAGER"] },
  { name: "Monthly Profit & Loss", href: "/reports/profit-loss", roles: ["CHAIN_OWNER", "BRANCH_MANAGER"], feature: "profit_loss_erp" },
  { name: "Audit Trail", href: "/audit-log", roles: ["CHAIN_OWNER", "BRANCH_MANAGER"], feature: "audit_log_viewer" },
  { name: "Payroll", href: "/reports/trainers", roles: ["CHAIN_OWNER", "BRANCH_MANAGER"], feature: "trainer_payroll" },
  { name: "Gym Settings", href: "/settings", roles: ["CHAIN_OWNER", "BRANCH_MANAGER"] },
  { name: "Staff & Roles", href: "/staff", roles: ["CHAIN_OWNER", "BRANCH_MANAGER"] },
];

const FEATURE_KEYS = ["leads_board", "retention_radar", "public_rate_card", "referral_program", "instagram_roi", "cash_drawer_close", "phone_masking", "audit_log_viewer", "profit_loss_erp", "biometric_sync", "mobile_fingerprint_checkin", "diet_plans", "beginner_onboarding", "micro_pos", "multi_branch_hq", "trainer_payroll", "member_app_otp", "amenity_credits", "slot_booking"];

type GymState = { planTier: PlanTier; featureOverridesJson: Prisma.JsonValue; subscriptionStatus: SubscriptionStatus; subscriptionStartsAt: Date; subscriptionEndsAt: Date | null; graceEndsAt: Date | null };
type Snapshot = { gym: GymState; settings: Array<{ key: string; value: string }>; settingKeys: string[] };

/**
 * Per-run isolation for a live server: a browser test cannot share the server's
 * database transaction, so the matrix snapshots exactly what it changes (the
 * gym's plan, module overrides, module switches and employee-access settings)
 * and restores it afterwards. Run under `node scripts/run-playwright-isolated.cjs`
 * to also get a throwaway database clone (fitness_e2e) per run.
 */
export class MatrixGym {
  readonly db = new PrismaClient();
  private snapshot: Snapshot | null = null;

  async capture(): Promise<void> {
    const gym = await this.db.gym.findUniqueOrThrow({ where: { id: MATRIX_GYM_ID }, select: { planTier: true, featureOverridesJson: true, subscriptionStatus: true, subscriptionStartsAt: true, subscriptionEndsAt: true, graceEndsAt: true } });
    const keys = [...FEATURE_KEYS, "role_permissions", "mask_member_phones_for_staff"];
    const settings = await this.db.setting.findMany({ where: { gymId: MATRIX_GYM_ID, key: { in: keys } }, select: { key: true, value: true } });
    this.snapshot = { gym, settings, settingKeys: keys };
    // Every module switched on and default employee access, so only the plan decides what is visible.
    await this.db.setting.deleteMany({ where: { gymId: MATRIX_GYM_ID, key: "role_permissions" } });
    for (const key of FEATURE_KEYS) {
      await this.db.setting.upsert({ where: { gymId_key: { gymId: MATRIX_GYM_ID, key } }, create: { gymId: MATRIX_GYM_ID, key, value: "true" }, update: { value: "true" } });
    }
    await this.db.gym.update({ where: { id: MATRIX_GYM_ID }, data: { featureOverridesJson: {} } });
    await this.db.rateLimit.deleteMany({ where: { key: { startsWith: "login:" } } });
  }

  async setTier(tier: PlanTier): Promise<void> {
    await this.db.gym.update({ where: { id: MATRIX_GYM_ID }, data: { planTier: tier } });
  }

  async restore(): Promise<void> {
    if (!this.snapshot) return;
    const { gym, settings, settingKeys } = this.snapshot;
    await this.db.gym.update({ where: { id: MATRIX_GYM_ID }, data: { planTier: gym.planTier, featureOverridesJson: gym.featureOverridesJson ?? {}, subscriptionStatus: gym.subscriptionStatus, subscriptionStartsAt: gym.subscriptionStartsAt, subscriptionEndsAt: gym.subscriptionEndsAt, graceEndsAt: gym.graceEndsAt } });
    await this.db.setting.deleteMany({ where: { gymId: MATRIX_GYM_ID, key: { in: settingKeys } } });
    if (settings.length) await this.db.setting.createMany({ data: settings.map((s) => ({ gymId: MATRIX_GYM_ID, ...s })) });
    await this.db.$disconnect();
  }

  /** Subscription state for lifecycle tests (restored by restore()). */
  async setSubscription(data: { subscriptionStatus?: SubscriptionStatus; subscriptionStartsAt?: Date; subscriptionEndsAt?: Date | null; graceEndsAt?: Date | null }): Promise<void> {
    await this.db.gym.update({ where: { id: MATRIX_GYM_ID }, data });
  }

  /** One module switch (Layer 2b) for the matrix gym. */
  async setModule(key: string, on: boolean): Promise<void> {
    const settingKey = key === "phone_masking" ? "mask_member_phones_for_staff" : key;
    await this.db.setting.upsert({ where: { gymId_key: { gymId: MATRIX_GYM_ID, key: settingKey } }, create: { gymId: MATRIX_GYM_ID, key: settingKey, value: String(on) }, update: { value: String(on) } });
  }

  async setOverrides(overrides: Record<string, boolean>): Promise<void> {
    await this.db.gym.update({ where: { id: MATRIX_GYM_ID }, data: { featureOverridesJson: overrides } });
  }

  async anyActiveMemberId(): Promise<string> {
    const member = await this.db.member.findFirstOrThrow({ where: { gymId: MATRIX_GYM_ID, isArchived: false }, orderBy: { createdAt: "asc" }, select: { id: true } });
    return member.id;
  }
}

export async function staffLogin(page: Page, email: string): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(DEMO_PASSWORD);
  await page.getByRole("button", { name: /^sign in$/i }).click();
  await page.waitForURL((url) => url.pathname !== "/login");
}

export async function platformAdminLogin(page: Page, db: PrismaClient): Promise<void> {
  const admin = await db.platformAdmin.findUniqueOrThrow({ where: { email: DEMO_E2E_ADMIN_EMAIL }, select: { id: true } });
  await page.goto("/super-admin/login");
  const useCode = page.getByRole("button", { name: /authenticator app code/i });
  if (await useCode.isVisible().catch(() => false)) await useCode.click();
  await page.getByLabel("Email").fill(DEMO_E2E_ADMIN_EMAIL);
  await page.getByLabel("Password").fill(DEMO_E2E_ADMIN_PASSWORD);
  let counter = Math.floor(Date.now() / 30_000);
  while (await db.rateLimit.findUnique({ where: { key: `platform:totp:used:${admin.id}:${counter}` } })) {
    await page.waitForTimeout(Math.max(250, (counter + 1) * 30_000 - Date.now() + 100));
    counter = Math.floor(Date.now() / 30_000);
  }
  await page.getByLabel("Authenticator code").fill(generateTotpCode(DEMO_E2E_TOTP_SECRET, counter));
  await page.getByRole("button", { name: /sign in with code/i }).click();
  await page.waitForURL((url) => url.pathname === "/super-admin");
}

/** Member sign-in link, as staff would share it on WhatsApp (src/backend/member-auth.ts). */
export function memberLink(memberId: string): string {
  return `/m/auth/link?t=${encodeURIComponent(signExpiring("member-link", memberId, 10 * 60_000))}`;
}

export async function openNav(page: Page): Promise<void> {
  if ((page.viewportSize()?.width ?? 1280) < 1024) {
    const open = page.getByRole("button", { name: "Open navigation" });
    if (await open.isVisible()) await open.click();
  }
  await expect(page.getByRole("navigation", { name: "Main navigation" })).toBeVisible();
}
