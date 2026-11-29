-- Batch 2: no silent tenant defaults, honest messaging status, job-run claims.

-- ─── 1. Remove the "default-gym" column defaults ─────────────────────────
-- Existing rows keep their gymId (no data change). From now on an INSERT that
-- omits gymId fails with a NOT NULL violation instead of landing in tenant #1.
-- ─── 2. Messaging: a send without a configured provider is recorded as
--        SKIPPED_UNCONFIGURED, never SENT.
-- AlterEnum
ALTER TYPE "NotificationStatus" ADD VALUE 'SKIPPED_UNCONFIGURED';

-- AlterTable
ALTER TABLE "Attendance" ALTER COLUMN "gymId" DROP DEFAULT;

-- AlterTable
ALTER TABLE "Member" ALTER COLUMN "gymId" DROP DEFAULT;

-- AlterTable
ALTER TABLE "Membership" ALTER COLUMN "gymId" DROP DEFAULT;

-- AlterTable
ALTER TABLE "MembershipPlan" ALTER COLUMN "gymId" DROP DEFAULT;

-- AlterTable
ALTER TABLE "Payment" ALTER COLUMN "gymId" DROP DEFAULT;

-- AlterTable
ALTER TABLE "User" ALTER COLUMN "gymId" DROP DEFAULT;

-- ─── 3. JobRun: idempotent claims for VPS cron jobs ─────────────────────
-- CreateTable
CREATE TABLE "JobRun" (
    "id" TEXT NOT NULL,
    "job" TEXT NOT NULL,
    "runKey" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "attempt" INTEGER NOT NULL DEFAULT 1,
    "host" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "summary" JSONB,
    "error" TEXT,

    CONSTRAINT "JobRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "JobRun_job_startedAt_idx" ON "JobRun"("job", "startedAt");

-- CreateIndex
CREATE UNIQUE INDEX "JobRun_job_runKey_key" ON "JobRun"("job", "runKey");

