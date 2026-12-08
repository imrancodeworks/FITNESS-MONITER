-- Super-Admin passkeys (WebAuthn second factor) and editable plan rules.
CREATE TABLE "PlatformAdminPasskey" (
    "id" TEXT NOT NULL,
    "adminId" TEXT NOT NULL,
    "credentialId" TEXT NOT NULL,
    "publicKey" BYTEA NOT NULL,
    "counter" BIGINT NOT NULL DEFAULT 0,
    "transports" TEXT,
    "deviceLabel" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMP(3),
    CONSTRAINT "PlatformAdminPasskey_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PlatformAdminPasskey_credentialId_key" ON "PlatformAdminPasskey"("credentialId");
CREATE INDEX "PlatformAdminPasskey_adminId_idx" ON "PlatformAdminPasskey"("adminId");
ALTER TABLE "PlatformAdminPasskey" ADD CONSTRAINT "PlatformAdminPasskey_adminId_fkey" FOREIGN KEY ("adminId") REFERENCES "PlatformAdmin"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "PlatformPlanRule" (
    "planTier" "PlanTier" NOT NULL,
    "maxActiveMembers" INTEGER NOT NULL,
    "maxStaffUsers" INTEGER NOT NULL,
    "featuresJson" JSONB NOT NULL,
    "rateLimitsJson" JSONB NOT NULL,
    "updatedBy" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PlatformPlanRule_pkey" PRIMARY KEY ("planTier")
);
