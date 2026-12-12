import test from "node:test";
import assert from "node:assert/strict";
import { effectiveBranchLimit } from "../src/shared/plan-catalog";
import { ChainMutationSchema, CreateChainSchema } from "../src/backend/platform-schemas";

test("branch limit: platform-set value always wins", () => {
  assert.equal(effectiveBranchLimit(3, ["ENTERPRISE", "ENTERPRISE"]), 3);
  assert.equal(effectiveBranchLimit(5, ["STARTER"]), 5);
});

test("branch limit: plan default is unlimited only when every branch is Enterprise", () => {
  assert.equal(effectiveBranchLimit(null, ["ENTERPRISE", "ENTERPRISE"]), null);
  assert.equal(effectiveBranchLimit(null, []), null);
  assert.equal(effectiveBranchLimit(null, ["ENTERPRISE", "GROWTH_PRO"]), 1);
  assert.equal(effectiveBranchLimit(undefined, ["STARTER"]), 1);
});

test("chain schemas: limits are 1-500 or null, unknown actions rejected", () => {
  assert.ok(CreateChainSchema.safeParse({ name: "Aimrix", ownerEmail: "o@x.com", maxBranches: null }).success);
  assert.ok(!CreateChainSchema.safeParse({ name: "Aimrix", ownerEmail: "o@x.com", maxBranches: 0 }).success);
  assert.ok(!CreateChainSchema.safeParse({ name: "Aimrix", ownerEmail: "o@x.com", maxBranches: 501 }).success);
  assert.ok(ChainMutationSchema.safeParse({ action: "update", name: "Aimrix", maxBranches: 10 }).success);
  assert.ok(ChainMutationSchema.safeParse({ action: "add-branch", gymId: "g1", branchCode: "KNY-01" }).success);
  assert.ok(!ChainMutationSchema.safeParse({ action: "delete-chain" }).success);
  assert.ok(!ChainMutationSchema.safeParse({ action: "add-branch", gymId: "g1", extra: true }).success);
});
