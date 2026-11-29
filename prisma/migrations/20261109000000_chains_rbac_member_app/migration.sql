-- Phase 5: multi-branch organizations, granular staff roles (RBAC),
-- cross-branch member roaming and member-app OTP sign-in.

-- CreateEnum
CREATE TYPE "Role" AS ENUM ('SUPER_ADMIN', 'CHAIN_OWNER', 'BRANCH_MANAGER', 'FRONT_DESK', 'TRAINER');

-- Convert the legacy free-text role IN PLACE (an auto-generated drop/add would
-- erase every user's role). Legacy ADMIN ran the gym → BRANCH_MANAGER;
-- legacy STAFF → FRONT_DESK. Anything unrecognised gets least privilege.
ALTER TABLE "User" ALTER COLUMN "role" DROP DEFAULT;
ALTER TABLE "User" ALTER COLUMN "role" TYPE "Role" USING (
    CASE UPPER(TRIM("role"))
        WHEN 'SUPER_ADMIN' THEN 'SUPER_ADMIN'
        WHEN 'CHAIN_OWNER' THEN 'CHAIN_OWNER'
        WHEN 'BRANCH_MANAGER' THEN 'BRANCH_MANAGER'
        WHEN 'ADMIN' THEN 'BRANCH_MANAGER'
        WHEN 'TRAINER' THEN 'TRAINER'
        ELSE 'FRONT_DESK'
    END
)::"Role";
ALTER TABLE "User" ALTER COLUMN "role" SET DEFAULT 'FRONT_DESK';

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "organizationId" TEXT,
ADD COLUMN     "trainerId" TEXT;

-- AlterTable
ALTER TABLE "Gym" ADD COLUMN     "branchCode" TEXT,
ADD COLUMN     "isActive" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "organizationId" TEXT;

-- AlterTable
ALTER TABLE "Member" ADD COLUMN     "isRoamingAllowed" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "Organization" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "ownerEmail" TEXT NOT NULL,
    "logoUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Organization_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MemberOtp" (
    "id" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MemberOtp_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MemberOtp_phone_createdAt_idx" ON "MemberOtp"("phone", "createdAt");
CREATE INDEX "Gym_organizationId_idx" ON "Gym"("organizationId");
CREATE UNIQUE INDEX "User_trainerId_key" ON "User"("trainerId");

-- AddForeignKey
ALTER TABLE "Gym" ADD CONSTRAINT "Gym_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "User" ADD CONSTRAINT "User_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "User" ADD CONSTRAINT "User_trainerId_fkey" FOREIGN KEY ("trainerId") REFERENCES "Trainer"("id") ON DELETE SET NULL ON UPDATE CASCADE;
