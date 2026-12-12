import { Prisma, type PlanTier, type PrismaClient } from "@prisma/client";
import { companySchemasEnabled, runInCompany } from "@/backend/tenancy/context";
import { acrossCompanies, claimCompanySchema, forgetLocations, locate, releaseCompanySchema } from "@/backend/tenancy/registry";
import { mergeCompany } from "@/backend/tenancy/move";
import { effectiveBranchLimit } from "@/shared/plan-catalog";
import { ensurePlanRules } from "@/backend/plan-rules";
import { controlDb as prisma, prisma as gymDb } from "@/backend/prisma";
import { writePlatformAudit } from "@/backend/platform-audit";

/**
 * Super-admin management of gym chains (Organization = chain, Gym = branch).
 * Every change is one transaction with its platform audit record.
 */
type Db = PrismaClient | Prisma.TransactionClient;
type Admin = { id: string; email: string };

/** Errors whose message is safe to show the operator (mapped to HTTP 400 by platformApiError). */
export class ChainRuleError extends Error { readonly status = 400; }

function transaction<T>(db: Db, callback: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return "$transaction" in db ? (db as PrismaClient).$transaction(callback) : callback(db);
}

function audit(tx: Db, admin: Admin, ip: string | null, action: string, targetGymId: string | null, beforeJson: Prisma.InputJsonValue, afterJson: Prisma.InputJsonValue) {
  return writePlatformAudit(tx, { adminId: admin.id, actorEmail: admin.email, action, targetGymId, ipAddress: ip, beforeJson, afterJson });
}

/** Serialize branch changes per chain so two concurrent "add branch" calls cannot exceed the cap. */
async function lockChain(tx: Prisma.TransactionClient, organizationId: string) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`platform:chain:${organizationId}`}, 0)) IS NULL AS locked`;
}

function assertRoomForBranch(maxBranches: number | null, tiers: PlanTier[], joining: PlanTier): number | null {
  if (tiers.length > 0 && [...tiers, joining].includes("STARTER")) {
    throw new ChainRuleError("The Starter plan is for a single location and cannot have branches. Upgrade those gyms to Growth Pro or Enterprise first.");
  }
  const limit = effectiveBranchLimit(maxBranches, [...tiers, joining]);
  if (limit !== null && tiers.length + 1 > limit) {
    throw new ChainRuleError(`Branch limit reached (${limit}). Raise this chain's branch limit, or move its gyms to the Enterprise plan.`);
  }
  return limit;
}

/** A gym with its own tables moves into the chain's before it can be a branch. All rules are checked first. */
async function bringIntoChain(chainSchema: string, organizationId: string, gymId: string) {
  const source = await locate("Gym", "id", gymId);
  if (source === chainSchema) return;
  if (!source) throw new ChainRuleError("Gym not found.");
  const [chain, joining, others] = await Promise.all([
    runInCompany(chainSchema, () => gymDb.organization.findUnique({ where: { id: organizationId }, select: { maxBranches: true, gyms: { select: { planTier: true } } } })),
    runInCompany(source, () => gymDb.gym.findUnique({ where: { id: gymId }, select: { planTier: true, organizationId: true, isDemo: true } })),
    runInCompany(source, () => gymDb.gym.count()),
  ]);
  if (!chain || !joining) throw new ChainRuleError("Gym not found.");
  if (joining.isDemo) throw new ChainRuleError("The demo gym cannot join a chain.");
  if (joining.organizationId) throw new ChainRuleError("That gym belongs to another chain. Remove it there first.");
  // A gym that once left a chain still shares that chain's tables, so only that chain can take it back.
  if (others !== 1) throw new ChainRuleError("That gym shares its data space with another chain's branches, so it can only rejoin that chain.");
  assertRoomForBranch(chain.maxBranches, chain.gyms.map((g) => g.planTier), joining.planTier);
  await mergeCompany(source, chainSchema);
  forgetLocations();
}

export async function listChains(db: Db = prisma): Promise<Awaited<ReturnType<typeof chainsIn>>> {
  await ensurePlanRules();
  if (!companySchemasEnabled() || db !== prisma) return chainsIn(db);
  const holders = await acrossCompanies<{ company: string | null }>((from, schema) => Prisma.sql`SELECT ${schema}::text AS company FROM ${from("Organization")} LIMIT 1`);
  const chains = [];
  for (const { company } of holders) chains.push(...(await runInCompany(company, () => chainsIn(gymDb))));
  return chains.sort((a, b) => a.name.localeCompare(b.name));
}

async function chainsIn(db: Db) {
  const orgs = await db.organization.findMany({
    orderBy: { name: "asc" },
    select: { id: true, name: true, ownerEmail: true, maxBranches: true, gyms: { select: { planTier: true } }, users: { where: { role: "CHAIN_OWNER" }, select: { email: true } } },
  });
  return orgs.map((org) => ({
    id: org.id, name: org.name, ownerEmail: org.ownerEmail, maxBranches: org.maxBranches,
    branchCount: org.gyms.length,
    branchLimit: effectiveBranchLimit(org.maxBranches, org.gyms.map((g) => g.planTier)),
    owners: org.users.map((u) => u.email),
  }));
}

export async function getChainDetail(organizationId: string, db: Db = prisma): Promise<Awaited<ReturnType<typeof chainIn>>> {
  await ensurePlanRules();
  if (!companySchemasEnabled() || db !== prisma) return chainIn(organizationId, db);
  const schema = await locate("Organization", "id", organizationId);
  const chain = await runInCompany(schema, () => chainIn(organizationId, gymDb));
  if (!chain || !schema) return chain;
  // Any gym that is still on its own can join.
  const alone = await acrossCompanies<{ id: string; name: string; slug: string; planTier: PlanTier }>((from) => Prisma.sql`
    SELECT "id", "name", "slug", "planTier"::text AS "planTier" FROM ${from("Gym")} WHERE "organizationId" IS NULL AND NOT "isDemo"`);
  return { ...chain, unlinkedGyms: alone.sort((a, b) => a.name.localeCompare(b.name)).slice(0, 500) };
}

async function chainIn(organizationId: string, db: Db) {
  const org = await db.organization.findUnique({
    where: { id: organizationId },
    select: {
      id: true, name: true, ownerEmail: true, maxBranches: true, createdAt: true,
      gyms: { orderBy: { name: "asc" }, select: { id: true, name: true, slug: true, branchCode: true, planTier: true, subscriptionStatus: true, isDemo: true } },
      users: { where: { role: "CHAIN_OWNER" }, select: { id: true, email: true, name: true, gymId: true } },
    },
  });
  if (!org) return null;
  const unlinkedGyms = await db.gym.findMany({
    where: { organizationId: null, isDemo: false },
    orderBy: { name: "asc" },
    take: 500,
    select: { id: true, name: true, slug: true, planTier: true },
  });
  return { ...org, branchLimit: effectiveBranchLimit(org.maxBranches, org.gyms.map((g) => g.planTier)), unlinkedGyms };
}

export async function createChain(input: { name: string; ownerEmail: string; maxBranches: number | null }, admin: Admin, ip: string | null, db: Db = prisma): Promise<{ id: string; name: string; ownerEmail: string; maxBranches: number | null }> {
  if (companySchemasEnabled() && db === prisma) {
    const schema = await claimCompanySchema();
    try {
      return await runInCompany(schema, () => createChain(input, admin, ip, gymDb));
    } catch (err) {
      await releaseCompanySchema(schema);
      throw err;
    }
  }
  return transaction(db, async (tx) => {
    const org = await tx.organization.create({ data: { name: input.name, ownerEmail: input.ownerEmail.toLowerCase(), maxBranches: input.maxBranches }, select: { id: true, name: true, ownerEmail: true, maxBranches: true } });
    await audit(tx, admin, ip, "PLATFORM_CHAIN_CREATED", null, {}, org);
    return org;
  });
}

export type ChainMutation =
  | { action: "update"; name: string; maxBranches: number | null }
  | { action: "add-branch"; gymId: string; branchCode?: string }
  | { action: "remove-branch"; gymId: string }
  | { action: "set-owner"; email: string }
  | { action: "remove-owner"; userId: string };

export async function mutateChain(organizationId: string, input: ChainMutation, admin: Admin, ip: string | null, db: Db = prisma): Promise<unknown> {
  await ensurePlanRules();
  if (companySchemasEnabled() && db === prisma) {
    const schema = await locate("Organization", "id", organizationId);
    if (schema) {
      if (input.action === "add-branch") await bringIntoChain(schema, organizationId, input.gymId);
      return runInCompany(schema, () => mutateChain(organizationId, input, admin, ip, gymDb));
    }
  }
  return transaction(db, async (tx) => {
    await lockChain(tx, organizationId);
    const org = await tx.organization.findUnique({ where: { id: organizationId }, select: { id: true, name: true, maxBranches: true, gyms: { select: { id: true, planTier: true } } } });
    if (!org) throw new ChainRuleError("Chain not found.");
    const tiers = org.gyms.map((g) => g.planTier);

    if (input.action === "update") {
      if (input.maxBranches !== null && input.maxBranches < org.gyms.length) {
        throw new ChainRuleError(`This chain already has ${org.gyms.length} branches. Remove branches before setting the limit to ${input.maxBranches}.`);
      }
      const after = await tx.organization.update({ where: { id: org.id }, data: { name: input.name, maxBranches: input.maxBranches }, select: { name: true, maxBranches: true } });
      await audit(tx, admin, ip, "PLATFORM_CHAIN_UPDATED", null, { organizationId: org.id, name: org.name, maxBranches: org.maxBranches }, { organizationId: org.id, ...after });
      return after;
    }

    if (input.action === "add-branch") {
      const gym = await tx.gym.findUnique({ where: { id: input.gymId }, select: { id: true, name: true, organizationId: true, planTier: true, isDemo: true } });
      if (!gym) throw new ChainRuleError("Gym not found.");
      if (gym.isDemo) throw new ChainRuleError("The demo gym cannot join a chain.");
      if (gym.organizationId === org.id) throw new ChainRuleError("That gym is already a branch of this chain.");
      if (gym.organizationId) throw new ChainRuleError("That gym belongs to another chain. Remove it there first.");
      const limit = assertRoomForBranch(org.maxBranches, tiers, gym.planTier);
      const branchCode = input.branchCode?.trim() || null;
      await tx.gym.update({ where: { id: gym.id }, data: { organizationId: org.id, branchCode } });
      // Staff of the branch join the chain's scope (as staff created later do, see actions/staff.ts).
      await tx.user.updateMany({ where: { gymId: gym.id, role: { not: "SUPER_ADMIN" } }, data: { organizationId: org.id } });
      await audit(tx, admin, ip, "PLATFORM_CHAIN_BRANCH_ADDED", gym.id, { organizationId: null }, { organizationId: org.id, chain: org.name, branchCode, branchesNow: org.gyms.length + 1, limit });
      return { branches: org.gyms.length + 1, limit };
    }

    if (input.action === "remove-branch") {
      const gym = await tx.gym.findUnique({ where: { id: input.gymId }, select: { id: true, organizationId: true, branchCode: true } });
      if (!gym || gym.organizationId !== org.id) throw new ChainRuleError("That gym is not a branch of this chain.");
      const homedOwner = await tx.user.findFirst({ where: { gymId: gym.id, role: "CHAIN_OWNER", organizationId: org.id }, select: { email: true } });
      if (homedOwner) throw new ChainRuleError(`${homedOwner.email} is a chain owner based at this branch. Remove them as owner first.`);
      await tx.gym.update({ where: { id: gym.id }, data: { organizationId: null, branchCode: null } });
      await tx.user.updateMany({ where: { gymId: gym.id, organizationId: org.id }, data: { organizationId: null } });
      await audit(tx, admin, ip, "PLATFORM_CHAIN_BRANCH_REMOVED", gym.id, { organizationId: org.id, branchCode: gym.branchCode }, { organizationId: null });
      return { branches: org.gyms.length - 1 };
    }

    if (input.action === "set-owner") {
      const user = await tx.user.findUnique({ where: { email: input.email.toLowerCase() }, select: { id: true, email: true, role: true, gymId: true, isActive: true } });
      if (!user) throw new ChainRuleError("No staff login with that email. Create it as a manager of one of the branches first.");
      if (!user.isActive) throw new ChainRuleError("That login is deactivated.");
      if (user.role === "SUPER_ADMIN") throw new ChainRuleError("That login is a platform super admin.");
      if (!org.gyms.some((g) => g.id === user.gymId)) throw new ChainRuleError("That login belongs to a gym outside this chain. Add its gym as a branch first.");
      // Bumping sessionVersion signs them out so the new role and branch switcher apply at next login.
      await tx.user.update({ where: { id: user.id }, data: { role: "CHAIN_OWNER", organizationId: org.id, sessionVersion: { increment: 1 } } });
      await tx.organization.update({ where: { id: org.id }, data: { ownerEmail: user.email } });
      await audit(tx, admin, ip, "PLATFORM_CHAIN_OWNER_SET", user.gymId, { email: user.email, role: user.role }, { email: user.email, role: "CHAIN_OWNER", organizationId: org.id });
      return { email: user.email };
    }

    const owner = await tx.user.findFirst({ where: { id: input.userId, role: "CHAIN_OWNER", organizationId: org.id }, select: { id: true, email: true, gymId: true } });
    if (!owner) throw new ChainRuleError("That person is not an owner of this chain.");
    await tx.user.update({ where: { id: owner.id }, data: { role: "BRANCH_MANAGER", sessionVersion: { increment: 1 } } });
    await audit(tx, admin, ip, "PLATFORM_CHAIN_OWNER_REMOVED", owner.gymId, { email: owner.email, role: "CHAIN_OWNER" }, { email: owner.email, role: "BRANCH_MANAGER" });
    return { email: owner.email };
  });
}
