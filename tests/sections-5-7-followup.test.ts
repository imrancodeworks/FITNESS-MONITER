import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { derivedAccessStatus, evaluateAccess, type AccessMember } from "../src/shared/access";
import { excelCellToIst, parseMachineTimestamp } from "../src/backend/attendance-import";

// 2026-12-05 00:00 IST
const DAY = new Date("2026-12-04T18:30:00Z");
const istAt = (h: number, m = 0) => new Date(DAY.getTime() + (h * 60 + m) * 60_000);
const membership = (patch: Partial<AccessMember["memberships"][number]> = {}) => ({
  id: "ms", startDate: new Date(DAY.getTime() - 10 * 86_400_000), endDate: new Date(DAY.getTime() + 20 * 86_400_000),
  fee: 1000, admissionFee: 0, discount: 0, allocations: [{ amount: 1000 }], plan: { name: "Monthly", fee: 1000 }, ...patch,
});
const sixToSeven = { startMinuteIst: 360, endMinuteIst: 420, ladiesOnly: false, isActive: true };
const slotOn = { slotBookingEnabled: true, ladiesOnlyWindows: [] };

describe("time-of-day rules never lock an entitled member out of the devices", () => {
  const member: AccessMember = { isArchived: false, accessStatus: "ACTIVE", gender: "MALE", assignedSlot: sixToSeven, memberships: [membership()] };

  it("the 00:05 IST sweep keeps a 06:00-07:00 slot member ACTIVE (was LOCKED_OUT all day)", () => {
    const decision = evaluateAccess(member, istAt(0, 5), slotOn);
    assert.equal(decision.allowed, false);
    assert.equal(decision.reason, "Outside assigned training slot window");
    assert.equal(decision.timeWindow, true);
    assert.equal(derivedAccessStatus("ACTIVE", decision), "ACTIVE");
    assert.equal(derivedAccessStatus("LOCKED_OUT", decision), "ACTIVE");
  });

  it("a ladies-only window denies entry but keeps the member's device access", () => {
    const decision = evaluateAccess({ ...member, assignedSlot: null }, istAt(10), { slotBookingEnabled: true, ladiesOnlyWindows: [{ startMinuteIst: 540, endMinuteIst: 660 }] });
    assert.equal(decision.reason, "Ladies-only training slot is active");
    assert.equal(derivedAccessStatus("ACTIVE", decision), "ACTIVE");
  });

  it("inside the slot the member is admitted", () => {
    assert.equal(evaluateAccess(member, istAt(6, 30), slotOn).allowed, true);
  });

  it("the real reason wins: expired, unpaid and frozen still lock out, even outside the slot", () => {
    const expired = evaluateAccess({ ...member, memberships: [membership({ endDate: new Date(DAY.getTime() - 2 * 86_400_000) })] }, istAt(0, 5), slotOn);
    assert.equal(expired.status, "REJECTED_EXPIRED");
    assert.equal(derivedAccessStatus("ACTIVE", expired), "LOCKED_OUT");
    const unpaid = evaluateAccess({ ...member, memberships: [membership({ allocations: [] })] }, istAt(0, 5), slotOn);
    assert.equal(unpaid.status, "REJECTED_UNPAID");
    assert.equal(derivedAccessStatus("ACTIVE", unpaid), "LOCKED_OUT");
    const frozen = evaluateAccess({ ...member, memberships: [membership({ freezes: [{ status: "ACTIVE", startDate: DAY, endDate: new Date(DAY.getTime() + 3 * 86_400_000) }] })] }, istAt(0, 5), slotOn);
    assert.equal(frozen.reason, "Membership is frozen/paused");
    assert.equal(derivedAccessStatus("ACTIVE", frozen), "LOCKED_OUT");
  });

  it("SUSPENDED stays sticky", () => {
    assert.equal(derivedAccessStatus("SUSPENDED", evaluateAccess({ ...member, accessStatus: "SUSPENDED" }, istAt(6, 30), slotOn)), "SUSPENDED");
  });
});

describe("bulk import timestamps are IST on any server", () => {
  const ist = (d: Date | null) => (d ? new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 16) : null);

  it("reads an .xlsx date cell (wall clock labelled UTC by exceljs) as IST", () => {
    assert.equal(ist(excelCellToIst(new Date(Date.UTC(2026, 11, 5, 7, 0)))), "2026-12-05T07:00");
  });

  it("treats ISO text without an offset as IST, and honours an explicit offset", () => {
    assert.equal(ist(parseMachineTimestamp("2026-12-05T07:00:00")), "2026-12-05T07:00");
    assert.equal(ist(parseMachineTimestamp("2026-12-05 07:00:00")), "2026-12-05T07:00");
    assert.equal(ist(parseMachineTimestamp("05/12/2026 07:00")), "2026-12-05T07:00");
    assert.equal(ist(parseMachineTimestamp("2026-12-05T01:30:00Z")), "2026-12-05T07:00");
    assert.equal(ist(parseMachineTimestamp("2026-12-05T07:00:00+05:30")), "2026-12-05T07:00");
  });

  it("rejects impossible dates and times instead of rolling them over", () => {
    assert.equal(parseMachineTimestamp("31/02/2026 07:00"), null);
    assert.equal(parseMachineTimestamp("2026-02-30"), null);
    assert.equal(parseMachineTimestamp("2026-12-05 24:30"), null);
  });
});
