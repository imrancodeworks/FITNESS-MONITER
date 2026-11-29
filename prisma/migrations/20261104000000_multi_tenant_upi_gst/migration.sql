-- Phase 1: Multi-tenant core, Indian UPI / GST payment fields.
-- Backward compatible: every existing row is assigned to the primary gym
-- ("default-gym"), which is provisioned here from the legacy Setting rows.

-- CreateEnum
CREATE TYPE "PaymentMode" AS ENUM ('CASH', 'UPI_QR', 'UPI_AUTOPAY', 'CARD', 'NETBANKING');

-- CreateTable
CREATE TABLE "Gym" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "email" TEXT,
    "address" TEXT,
    "city" TEXT,
    "state" TEXT,
    "pincode" TEXT,
    "gstin" TEXT,
    "upiId" TEXT NOT NULL DEFAULT '',
    "upiMerchantName" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Gym_pkey" PRIMARY KEY ("id")
);

-- Provision the primary gym before any foreign key references it.
INSERT INTO "Gym" ("id", "name", "phone", "email", "address", "upiMerchantName", "updatedAt")
SELECT
    'default-gym',
    COALESCE(NULLIF((SELECT "value" FROM "Setting" WHERE "key" = 'gymName'), ''), 'Fitness Monitoring'),
    NULLIF((SELECT "value" FROM "Setting" WHERE "key" = 'gymPhone'), ''),
    NULLIF((SELECT "value" FROM "Setting" WHERE "key" = 'gymEmail'), ''),
    NULLIF((SELECT "value" FROM "Setting" WHERE "key" = 'gymAddress'), ''),
    COALESCE(NULLIF((SELECT "value" FROM "Setting" WHERE "key" = 'gymName'), ''), 'Fitness Monitoring'),
    CURRENT_TIMESTAMP
ON CONFLICT ("id") DO NOTHING;

-- DropIndex (uniqueness becomes per-gym)
DROP INDEX "Member_memberId_key";
DROP INDEX "Member_phoneNumber_key";

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "gymId" TEXT NOT NULL DEFAULT 'default-gym';
ALTER TABLE "Member" ADD COLUMN     "gymId" TEXT NOT NULL DEFAULT 'default-gym';
ALTER TABLE "MembershipPlan" ADD COLUMN     "gymId" TEXT NOT NULL DEFAULT 'default-gym';
ALTER TABLE "Membership" ADD COLUMN     "gymId" TEXT NOT NULL DEFAULT 'default-gym';
ALTER TABLE "Attendance" ADD COLUMN     "gymId" TEXT NOT NULL DEFAULT 'default-gym';
ALTER TABLE "Payment" ADD COLUMN     "cgstAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
ADD COLUMN     "gymId" TEXT NOT NULL DEFAULT 'default-gym',
ADD COLUMN     "isSplitPayment" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "mode" "PaymentMode" NOT NULL DEFAULT 'CASH',
ADD COLUMN     "sacCode" TEXT NOT NULL DEFAULT '999723',
ADD COLUMN     "sgstAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
ADD COLUMN     "splitCashAmount" DOUBLE PRECISION,
ADD COLUMN     "splitUpiAmount" DOUBLE PRECISION,
ADD COLUMN     "taxPercent" DOUBLE PRECISION NOT NULL DEFAULT 0;

-- Backfill the structured payment mode from the legacy free-text method.
UPDATE "Payment" SET "mode" = CASE UPPER(TRIM("method"))
    WHEN 'UPI' THEN 'UPI_QR'::"PaymentMode"
    WHEN 'UPI_QR' THEN 'UPI_QR'::"PaymentMode"
    WHEN 'UPI_AUTOPAY' THEN 'UPI_AUTOPAY'::"PaymentMode"
    WHEN 'CARD' THEN 'CARD'::"PaymentMode"
    WHEN 'BANK' THEN 'NETBANKING'::"PaymentMode"
    WHEN 'BANK_TRANSFER' THEN 'NETBANKING'::"PaymentMode"
    WHEN 'NETBANKING' THEN 'NETBANKING'::"PaymentMode"
    ELSE 'CASH'::"PaymentMode"
END;

-- CreateIndex
CREATE INDEX "User_gymId_idx" ON "User"("gymId");
CREATE INDEX "Member_gymId_idx" ON "Member"("gymId");
CREATE UNIQUE INDEX "Member_gymId_memberId_key" ON "Member"("gymId", "memberId");
CREATE UNIQUE INDEX "Member_gymId_phoneNumber_key" ON "Member"("gymId", "phoneNumber");
CREATE INDEX "MembershipPlan_gymId_idx" ON "MembershipPlan"("gymId");
CREATE INDEX "Membership_gymId_idx" ON "Membership"("gymId");
CREATE INDEX "Payment_gymId_idx" ON "Payment"("gymId");
CREATE INDEX "Payment_gymId_date_idx" ON "Payment"("gymId", "date");
CREATE INDEX "Attendance_gymId_date_idx" ON "Attendance"("gymId", "date");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_gymId_fkey" FOREIGN KEY ("gymId") REFERENCES "Gym"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Member" ADD CONSTRAINT "Member_gymId_fkey" FOREIGN KEY ("gymId") REFERENCES "Gym"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "MembershipPlan" ADD CONSTRAINT "MembershipPlan_gymId_fkey" FOREIGN KEY ("gymId") REFERENCES "Gym"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_gymId_fkey" FOREIGN KEY ("gymId") REFERENCES "Gym"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_gymId_fkey" FOREIGN KEY ("gymId") REFERENCES "Gym"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Attendance" ADD CONSTRAINT "Attendance_gymId_fkey" FOREIGN KEY ("gymId") REFERENCES "Gym"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
