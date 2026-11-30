-- AlterEnum: Add new values to LeadSource safely
ALTER TYPE "LeadSource" ADD VALUE IF NOT EXISTS 'RATE_CARD_QR';
ALTER TYPE "LeadSource" ADD VALUE IF NOT EXISTS 'INSTAGRAM';
ALTER TYPE "LeadSource" ADD VALUE IF NOT EXISTS 'REFERRAL';

-- AlterTable Gym: Add slug column and backfill safely
ALTER TABLE "Gym" ADD COLUMN IF NOT EXISTS "slug" TEXT;

UPDATE "Gym"
SET "slug" = LOWER(REGEXP_REPLACE(REGEXP_REPLACE("name", '[^a-zA-Z0-9]+', '-', 'g'), '^-+|-+$', '', 'g')) || '-' || SUBSTRING("id"::text FROM 1 FOR 6)
WHERE "slug" IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "Gym_slug_key" ON "Gym"("slug");

-- AlterTable Member: Add referral tracking columns and index
ALTER TABLE "Member" ADD COLUMN IF NOT EXISTS "referredByMemberId" TEXT;
ALTER TABLE "Member" ADD COLUMN IF NOT EXISTS "referralRewardStatus" TEXT NOT NULL DEFAULT 'NONE';
ALTER TABLE "Member" ADD COLUMN IF NOT EXISTS "referralRewardNote" TEXT;

CREATE INDEX IF NOT EXISTS "Member_gymId_referredByMemberId_idx" ON "Member"("gymId", "referredByMemberId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'Member_referredByMemberId_fkey'
  ) THEN
    ALTER TABLE "Member" ADD CONSTRAINT "Member_referredByMemberId_fkey"
    FOREIGN KEY ("referredByMemberId") REFERENCES "Member"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- CreateTable: InstagramPost
CREATE TABLE IF NOT EXISTS "InstagramPost" (
    "id" TEXT NOT NULL,
    "gymId" TEXT NOT NULL,
    "title" TEXT,
    "postUrl" TEXT NOT NULL,
    "externalPostId" TEXT,
    "postedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "views" INTEGER NOT NULL DEFAULT 0,
    "likes" INTEGER NOT NULL DEFAULT 0,
    "comments" INTEGER NOT NULL DEFAULT 0,
    "sourceType" TEXT NOT NULL DEFAULT 'MANUAL',
    "lastSyncedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InstagramPost_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "InstagramPost_gymId_externalPostId_key" ON "InstagramPost"("gymId", "externalPostId");
CREATE INDEX IF NOT EXISTS "InstagramPost_gymId_postedAt_idx" ON "InstagramPost"("gymId", "postedAt");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'InstagramPost_gymId_fkey'
  ) THEN
    ALTER TABLE "InstagramPost" ADD CONSTRAINT "InstagramPost_gymId_fkey"
    FOREIGN KEY ("gymId") REFERENCES "Gym"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;

-- AlterTable Lead: Add follow-up, instagram post attribution, and indexes
ALTER TABLE "Lead" ADD COLUMN IF NOT EXISTS "followUpDueDate" TIMESTAMP(3);
ALTER TABLE "Lead" ADD COLUMN IF NOT EXISTS "instagramPostId" TEXT;

CREATE INDEX IF NOT EXISTS "Lead_gymId_status_followUpDueDate_idx" ON "Lead"("gymId", "status", "followUpDueDate");
CREATE INDEX IF NOT EXISTS "Lead_gymId_source_idx" ON "Lead"("gymId", "source");
CREATE INDEX IF NOT EXISTS "Lead_gymId_instagramPostId_idx" ON "Lead"("gymId", "instagramPostId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'Lead_instagramPostId_fkey'
  ) THEN
    ALTER TABLE "Lead" ADD CONSTRAINT "Lead_instagramPostId_fkey"
    FOREIGN KEY ("instagramPostId") REFERENCES "InstagramPost"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
