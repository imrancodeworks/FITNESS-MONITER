import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { can, rolesWith, type Capability } from "../src/shared/permissions";

describe("RBAC Enforcement", () => {
  it("Trainer role is strictly limited to pt.punch and blocked from desk, billing, settings and finance", () => {
    // Permitted capability
    assert.equal(can("TRAINER", "pt.punch"), true, "Trainer must have pt.punch");

    // Blocked capabilities
    const blockedForTrainer: Capability[] = [
      "desk.operate",
      "pt.sell",
      "pt.manage",
      "finance.view",
      "payroll.view",
      "settings.manage",
      "devices.manage",
      "staff.manage",
      "branch.switch",
      "hq.view",
    ];

    for (const cap of blockedForTrainer) {
      assert.equal(can("TRAINER", cap), false, `Trainer must NOT have ${cap}`);
    }
  });

  it("Front Desk role is blocked from settings.manage, finance.view, payroll.view, devices and staff", () => {
    // Permitted capabilities
    assert.equal(can("FRONT_DESK", "desk.operate"), true);
    assert.equal(can("FRONT_DESK", "pt.sell"), true);
    assert.equal(can("FRONT_DESK", "pt.punch"), true);

    // Blocked capabilities
    const blockedForFrontDesk: Capability[] = [
      "settings.manage",
      "finance.view", // Payment voids and revenue totals
      "payroll.view",
      "devices.manage",
      "staff.manage",
      "branch.switch",
      "hq.view",
    ];

    for (const cap of blockedForFrontDesk) {
      assert.equal(can("FRONT_DESK", cap), false, `Front Desk must NOT have ${cap}`);
    }
  });

  it("Branch Manager possesses desk, billing, settings and finance view capabilities", () => {
    const managerCapabilities: Capability[] = [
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

    for (const cap of managerCapabilities) {
      assert.equal(can("BRANCH_MANAGER", cap), true, `Branch Manager must have ${cap}`);
    }
  });

  it("Payment voiding and financial reporting strictly require finance.view capability", () => {
    const authorizedRoles = rolesWith("finance.view");
    assert.ok(authorizedRoles.includes("BRANCH_MANAGER"), "BRANCH_MANAGER must have finance.view");
    assert.ok(authorizedRoles.includes("CHAIN_OWNER"), "CHAIN_OWNER must have finance.view");
    assert.ok(authorizedRoles.includes("SUPER_ADMIN"), "SUPER_ADMIN must have finance.view");

    assert.equal(authorizedRoles.includes("FRONT_DESK"), false, "FRONT_DESK must NOT have finance.view");
    assert.equal(authorizedRoles.includes("TRAINER"), false, "TRAINER must NOT have finance.view");
  });
});
