CREATE TYPE "PlanTier" AS ENUM ('STARTER', 'GROWTH_PRO', 'ENTERPRISE');
CREATE TYPE "SubscriptionStatus" AS ENUM ('TRIAL', 'ACTIVE', 'GRACE', 'SUSPENDED');

ALTER TABLE "Gym"
  ADD COLUMN "planTier" "PlanTier" NOT NULL DEFAULT 'STARTER',
  ADD COLUMN "subscriptionStatus" "SubscriptionStatus" NOT NULL DEFAULT 'TRIAL',
  ADD COLUMN "subscriptionStartsAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "subscriptionEndsAt" TIMESTAMP(3),
  ADD COLUMN "graceEndsAt" TIMESTAMP(3),
  ADD COLUMN "maxActiveMembers" INTEGER DEFAULT 250,
  ADD COLUMN "maxStaffUsers" INTEGER DEFAULT 3,
  ADD COLUMN "featureOverridesJson" JSONB NOT NULL DEFAULT '{}',
  ADD COLUMN "isDemo" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "billingNotes" TEXT,
  ADD COLUMN "lastRenewedAt" TIMESTAMP(3);

CREATE INDEX "Gym_subscriptionStatus_subscriptionEndsAt_idx" ON "Gym"("subscriptionStatus", "subscriptionEndsAt");
CREATE INDEX "Gym_planTier_subscriptionStatus_idx" ON "Gym"("planTier", "subscriptionStatus");
CREATE INDEX "Gym_isDemo_idx" ON "Gym"("isDemo");

UPDATE "Gym"
SET "planTier" = 'ENTERPRISE', "subscriptionStatus" = 'ACTIVE',
    "subscriptionStartsAt" = CURRENT_TIMESTAMP,
    "subscriptionEndsAt" = TIMESTAMP '2999-12-31 23:59:59.999',
    "graceEndsAt" = NULL, "maxActiveMembers" = NULL, "maxStaffUsers" = NULL
WHERE "id" IN ('default-gym', 'aimrix-tvm') OR "slug" IN ('default-gym', 'aimrix-tvm');

CREATE TABLE "PlatformAdmin" (
  "id" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "passwordHash" TEXT NOT NULL,
  "totpSecretEncrypted" TEXT,
  "totpEnabled" BOOLEAN NOT NULL DEFAULT false,
  "sessionVersion" INTEGER NOT NULL DEFAULT 1,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "lastLoginAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PlatformAdmin_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PlatformAdmin_email_key" ON "PlatformAdmin"("email");

CREATE TABLE "PlatformAuditLog" (
  "id" TEXT NOT NULL,
  "adminId" TEXT,
  "actorEmail" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "targetGymId" TEXT,
  "ipAddress" TEXT,
  "beforeJson" JSONB,
  "afterJson" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PlatformAuditLog_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PlatformAuditLog_adminId_fkey" FOREIGN KEY ("adminId") REFERENCES "PlatformAdmin"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "PlatformAuditLog_createdAt_idx" ON "PlatformAuditLog"("createdAt");
CREATE INDEX "PlatformAuditLog_adminId_createdAt_idx" ON "PlatformAuditLog"("adminId", "createdAt");
CREATE INDEX "PlatformAuditLog_targetGymId_createdAt_idx" ON "PlatformAuditLog"("targetGymId", "createdAt");
CREATE INDEX "PlatformAuditLog_action_createdAt_idx" ON "PlatformAuditLog"("action", "createdAt");

CREATE OR REPLACE FUNCTION platform_audit_log_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'PlatformAuditLog is append-only (% blocked)', TG_OP USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER platform_audit_log_append_only
  BEFORE UPDATE OR DELETE ON "PlatformAuditLog"
  FOR EACH ROW EXECUTE FUNCTION platform_audit_log_append_only();
