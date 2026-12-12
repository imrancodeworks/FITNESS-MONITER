import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { prisma } from "../src/backend/prisma";
import { mutatePlatformGym } from "../src/backend/platform-governance";
import { ChainRuleError, createChain, mutateChain } from "../src/backend/platform-chains";

const admin = { id: "", email: "chain-test@platform.local" };

/** Audit rows reference a real admin, so create one inside the rolled-back transaction. */
async function makeAdmin(tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0]) {
  const row = await tx.platformAdmin.create({ data: { email: `admin-${randomUUID()}@platform.test`, name: "Chain Test Admin", passwordHash: "x" } });
  admin.id = row.id; admin.email = row.email;
}
class Rollback extends Error {}

/** Runs fn inside a transaction that is always rolled back, so the database is left untouched. */
async function inRollback(fn: (tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0]) => Promise<void>) {
  await prisma.$transaction(async (tx) => { await fn(tx); throw new Rollback(); }, { timeout: 30_000 }).catch((e) => { if (!(e instanceof Rollback)) throw e; });
}

async function makeGym(tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0], tier: "STARTER" | "ENTERPRISE") {
  const id = randomUUID();
  const gym = await tx.gym.create({ data: { id, name: `Chain test ${id.slice(0, 6)}`, slug: `chain-test-${id.slice(0, 8)}`, planTier: tier, subscriptionStatus: "ACTIVE" } });
  const user = await tx.user.create({ data: { gymId: gym.id, name: "Branch Manager", email: `mgr-${id}@chain.test`, password: "x", role: "BRANCH_MANAGER" } });
  return { gym, user };
}

describe("Super-admin chains (branches)", () => {
  after(async () => { await prisma.$disconnect(); });

  it("enforces the branch limit, moves staff scope, and guards owner rules", async () => {
    await inRollback(async (tx) => {
      await makeAdmin(tx);
      const a = await makeGym(tx, "ENTERPRISE"), b = await makeGym(tx, "ENTERPRISE"), c = await makeGym(tx, "ENTERPRISE");
      const org = await createChain({ name: "Test Chain", ownerEmail: "o@chain.test", maxBranches: 2 }, admin, null, tx);

      await mutateChain(org.id, { action: "add-branch", gymId: a.gym.id, branchCode: "A-01" }, admin, null, tx);
      await mutateChain(org.id, { action: "add-branch", gymId: b.gym.id }, admin, null, tx);
      assert.equal((await tx.user.findUnique({ where: { id: a.user.id } }))?.organizationId, org.id, "branch staff join the chain scope");

      await assert.rejects(mutateChain(org.id, { action: "add-branch", gymId: c.gym.id }, admin, null, tx), (e) => e instanceof ChainRuleError && /limit reached \(2\)/.test(e.message));
      await assert.rejects(mutateChain(org.id, { action: "update", name: "Test Chain", maxBranches: 1 }, admin, null, tx), ChainRuleError, "cannot lower below current branches");

      await mutateChain(org.id, { action: "update", name: "Test Chain", maxBranches: null }, admin, null, tx);
      await mutateChain(org.id, { action: "add-branch", gymId: c.gym.id }, admin, null, tx); // all Enterprise -> unlimited

      const other = await createChain({ name: "Other", ownerEmail: "x@chain.test", maxBranches: null }, admin, null, tx);
      await assert.rejects(mutateChain(other.id, { action: "add-branch", gymId: a.gym.id }, admin, null, tx), /another chain/);

      await mutateChain(org.id, { action: "set-owner", email: a.user.email }, admin, null, tx);
      const owner = await tx.user.findUnique({ where: { id: a.user.id } });
      assert.equal(owner?.role, "CHAIN_OWNER");
      assert.equal(owner?.sessionVersion, 1, "owner is signed out once");
      await assert.rejects(mutateChain(org.id, { action: "remove-branch", gymId: a.gym.id }, admin, null, tx), /chain owner based at this branch/);
      await assert.rejects(mutateChain(org.id, { action: "set-owner", email: "nobody@chain.test" }, admin, null, tx), /No staff login/);

      await mutateChain(org.id, { action: "remove-branch", gymId: b.gym.id }, admin, null, tx);
      assert.equal((await tx.gym.findUnique({ where: { id: b.gym.id } }))?.organizationId, null);
      assert.equal((await tx.user.findUnique({ where: { id: b.user.id } }))?.organizationId, null);

      await mutateChain(org.id, { action: "remove-owner", userId: a.user.id }, admin, null, tx);
      assert.equal((await tx.user.findUnique({ where: { id: a.user.id } }))?.role, "BRANCH_MANAGER");

      const audited = await tx.platformAuditLog.count({ where: { action: { startsWith: "PLATFORM_CHAIN_" }, actorEmail: admin.email } });
      assert.ok(audited >= 8, `every chain change is audited (got ${audited})`);
    });
  });

  it("Starter is single-location: no second branch, even with a raised chain limit, and no downgrade inside a chain", async () => {
    await inRollback(async (tx) => {
      await makeAdmin(tx);
      const a = await makeGym(tx, "STARTER"), b = await makeGym(tx, "ENTERPRISE");
      const org = await createChain({ name: "Starter Chain", ownerEmail: "s@chain.test", maxBranches: 5 }, admin, null, tx);
      await mutateChain(org.id, { action: "add-branch", gymId: a.gym.id }, admin, null, tx);
      await assert.rejects(mutateChain(org.id, { action: "add-branch", gymId: b.gym.id }, admin, null, tx), /single location/);

      const c = await makeGym(tx, "ENTERPRISE"), d = await makeGym(tx, "ENTERPRISE");
      const pair = await createChain({ name: "Pair", ownerEmail: "p@chain.test", maxBranches: null }, admin, null, tx);
      await mutateChain(pair.id, { action: "add-branch", gymId: c.gym.id }, admin, null, tx);
      await mutateChain(pair.id, { action: "add-branch", gymId: d.gym.id }, admin, null, tx);
      await assert.rejects(mutatePlatformGym({ gymId: c.gym.id, action: "tier", planTier: "STARTER" }, admin, null, tx), /single location/);
    });
  });
});
