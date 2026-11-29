-- Batch 1: tenant-scoped settings, session revocation, idempotent billing,
-- DB-enforced UTR uniqueness, append-only audit log, shared rate limiter.
-- Every step is safe on a non-empty database (backfills run before NOT NULL /
-- UNIQUE constraints are added).

-- ─── 1. Setting: global key/value → per-gym ──────────────────────────────
ALTER TABLE "Setting" ADD COLUMN "gymId" TEXT;
ALTER TABLE "Setting" ADD COLUMN "id" TEXT;
ALTER TABLE "Setting" DROP CONSTRAINT "Setting_pkey";

-- The old rows applied to every gym, so each gym receives its own copy:
-- behaviour is unchanged on day one, and from now on gyms diverge safely.
INSERT INTO "Setting" ("id", "gymId", "key", "value", "description", "updatedAt")
SELECT gen_random_uuid()::text, g."id", s."key", s."value", s."description", s."updatedAt"
FROM "Setting" s
CROSS JOIN "Gym" g
WHERE s."gymId" IS NULL;

-- Remove the original global rows (copied above; orphaned if no gym exists).
DELETE FROM "Setting" WHERE "gymId" IS NULL;

ALTER TABLE "Setting" ALTER COLUMN "gymId" SET NOT NULL;
ALTER TABLE "Setting" ALTER COLUMN "id" SET NOT NULL;
ALTER TABLE "Setting" ADD CONSTRAINT "Setting_pkey" PRIMARY KEY ("id");
CREATE UNIQUE INDEX "Setting_gymId_key_key" ON "Setting"("gymId", "key");
ALTER TABLE "Setting" ADD CONSTRAINT "Setting_gymId_fkey"
  FOREIGN KEY ("gymId") REFERENCES "Gym"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ─── 2. User.sessionVersion (revoke sessions on password/role change) ────
ALTER TABLE "User" ADD COLUMN "sessionVersion" INTEGER NOT NULL DEFAULT 0;

-- ─── 3. Idempotency keys ─────────────────────────────────────────────────
ALTER TABLE "Membership" ADD COLUMN "idempotencyKey" TEXT;
ALTER TABLE "Payment" ADD COLUMN "idempotencyKey" TEXT;
CREATE UNIQUE INDEX "Membership_gymId_idempotencyKey_key" ON "Membership"("gymId", "idempotencyKey");
CREATE UNIQUE INDEX "Payment_gymId_idempotencyKey_key" ON "Payment"("gymId", "idempotencyKey");

-- ─── 4. Payment.utrKey (one live payment per UTR per gym) ────────────────
ALTER TABLE "Payment" ADD COLUMN "utrKey" TEXT;
-- Backfill only the earliest live payment for each (gym, reference); any
-- historical duplicates keep their referenceNumber but get no utrKey, so the
-- unique index can be created without touching existing financial rows.
UPDATE "Payment" p
SET "utrKey" = ranked."referenceNumber"
FROM (
  SELECT "id", "referenceNumber",
         ROW_NUMBER() OVER (PARTITION BY "gymId", "referenceNumber" ORDER BY "createdAt", "id") AS rn
  FROM "Payment"
  WHERE "referenceNumber" IS NOT NULL
    AND "referenceNumber" <> ''
    AND "mode" <> 'CASH'
    AND NOT "isReversed"
) ranked
WHERE p."id" = ranked."id" AND ranked.rn = 1;
CREATE UNIQUE INDEX "Payment_gymId_utrKey_key" ON "Payment"("gymId", "utrKey");

-- ─── 5. AuditLog: tenant, actor, before/after, request metadata ─────────
ALTER TABLE "AuditLog"
  ADD COLUMN "gymId" TEXT,
  ADD COLUMN "actorRole" TEXT,
  ADD COLUMN "entity" TEXT,
  ADD COLUMN "entityId" TEXT,
  ADD COLUMN "beforeJson" JSONB,
  ADD COLUMN "afterJson" JSONB,
  ADD COLUMN "ip" TEXT,
  ADD COLUMN "userAgent" TEXT,
  ALTER COLUMN "details" SET DEFAULT '{}';

-- Backfill tenant from the member, else from the acting user.
UPDATE "AuditLog" a SET "gymId" = m."gymId"
FROM "Member" m WHERE a."memberId" = m."id" AND a."gymId" IS NULL;
UPDATE "AuditLog" a SET "gymId" = u."gymId", "actorRole" = u."role"::text
FROM "User" u WHERE a."userId" = u."id" AND a."gymId" IS NULL;

CREATE INDEX "AuditLog_gymId_createdAt_idx" ON "AuditLog"("gymId", "createdAt");
CREATE INDEX "AuditLog_memberId_createdAt_idx" ON "AuditLog"("memberId", "createdAt");
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_gymId_fkey"
  FOREIGN KEY ("gymId") REFERENCES "Gym"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Append-only: reject UPDATE / DELETE at the database level (backfill above
-- runs first). TRUNCATE is still possible for the DB owner, e.g. in tests.
CREATE OR REPLACE FUNCTION audit_log_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'AuditLog is append-only (% blocked)', TG_OP USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER audit_log_append_only
  BEFORE UPDATE OR DELETE ON "AuditLog"
  FOR EACH ROW EXECUTE FUNCTION audit_log_append_only();

-- ─── 6. RateLimit (shared login / OTP / kiosk throttle) ─────────────────
CREATE TABLE "RateLimit" (
    "key" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,
    "windowStart" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "RateLimit_pkey" PRIMARY KEY ("key")
);
CREATE INDEX "RateLimit_windowStart_idx" ON "RateLimit"("windowStart");
