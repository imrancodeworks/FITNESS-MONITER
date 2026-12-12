import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  istDateKey,
  istMidnight,
  istAddMonths,
  istAddDays,
  formatIst,
} from "../src/shared/ist-date";
import { runNamedJob } from "../src/backend/jobs/definitions";
import { prisma } from "../src/backend/prisma";

describe("IST Timezone & Job Idempotency", () => {
  it("IST date helper accurately handles 00:30 IST under UTC runtime and clamps month additions", () => {
    // 2026-11-28 19:00:00 UTC == 2026-11-29 00:30:00 IST (+05:30)
    const earlyMorningIst = new Date("2026-11-28T19:00:00.000Z");

    // Under UTC or any local clock, istDateKey must place this instant on Nov 29
    const key = istDateKey(earlyMorningIst);
    assert.equal(key, "2026-11-29", "00:30 IST must belong to the new IST calendar day");

    const formatted = formatIst(earlyMorningIst, "yyyy-MM-dd HH:mm");
    assert.equal(formatted, "2026-11-29 00:30", "formatIst must display exact IST clock time");

    // Test month-end clamping: 31 March + 1 month = 30 April (not May)
    const march31 = istMidnight("2026-03-31");
    const aprilEnd = istAddMonths(march31, 1);
    assert.equal(istDateKey(aprilEnd), "2026-04-30", "31 Mar + 1 month must clamp to 30 Apr without skipping into May");

    // 31 January + 1 month in leap year (2024) / non-leap year (2025/2026)
    const jan31 = istMidnight("2026-01-31");
    const febEnd = istAddMonths(jan31, 1);
    assert.equal(istDateKey(febEnd), "2026-02-28", "31 Jan + 1 month in non-leap year must clamp to 28 Feb");

    // Next day from 30 Apr is 1 May
    const mayFirst = istAddDays(aprilEnd, 1);
    assert.equal(istDateKey(mayFirst), "2026-05-01", "30 Apr + 1 day must equal 01 May");
  });

  it("Job-run claim lock strictly prevents duplicate same-day execution", async () => {
    const testRunKey = `test-idem-run-${Date.now()}`;

    try {
      // First execution claims and runs
      const firstOutcome = await runNamedJob("daily-maintenance", {
        dryRun: true,
        runKey: testRunKey,
      });

      assert.equal(firstOutcome.status, "SUCCEEDED");
      assert.equal(firstOutcome.runKey, testRunKey);

      // Now create a completed JobRun record to simulate recorded completion
      await prisma.jobRun.create({
        data: {
          job: "daily-maintenance",
          runKey: testRunKey,
          status: "SUCCEEDED",
          startedAt: new Date(),
          finishedAt: new Date(),
          summary: { ok: true },
        },
      });

      // Second execution attempt without --force must be SKIPPED
      const secondOutcome = await runNamedJob("daily-maintenance", {
        dryRun: false,
        runKey: testRunKey,
      });

      assert.equal(secondOutcome.status, "SKIPPED", "Same-day run must be skipped when already succeeded");
      assert.ok(
        secondOutcome.reason.includes("already succeeded"),
        "Skip reason must state job already succeeded"
      );
    } finally {
      await prisma.jobRun.deleteMany({ where: { runKey: testRunKey } });
    }
  });
});
