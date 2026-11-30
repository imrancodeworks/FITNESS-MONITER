CREATE TYPE "FitnessGoal" AS ENUM ('FAT_LOSS','MUSCLE_GAIN','MAINTENANCE','STRENGTH','GENERAL_FITNESS');
CREATE TYPE "DietPreference" AS ENUM ('VEG','NON_VEG','EGGETARIAN','VEGAN');
CREATE TYPE "MemberGender" AS ENUM ('MALE','FEMALE','OTHER','UNSPECIFIED');
CREATE TYPE "DietPlanSource" AS ENUM ('MANUAL','ML_PHASE2');
CREATE TYPE "OnboardingStatus" AS ENUM ('PENDING','COMPLETED','SKIPPED');
CREATE TYPE "PosPaymentMode" AS ENUM ('CASH','UPI');

ALTER TABLE "Member" ADD COLUMN "heightCm" DOUBLE PRECISION, ADD COLUMN "weightKg" DOUBLE PRECISION,
  ADD COLUMN "fitnessGoal" "FitnessGoal", ADD COLUMN "dietPreference" "DietPreference",
  ADD COLUMN "assignedSlotId" TEXT;
ALTER TABLE "Member" ALTER COLUMN "gender" DROP DEFAULT;
ALTER TABLE "Member" ALTER COLUMN "gender" TYPE "MemberGender" USING
  (CASE UPPER(COALESCE("gender", 'UNSPECIFIED')) WHEN 'MALE' THEN 'MALE' WHEN 'FEMALE' THEN 'FEMALE' WHEN 'OTHER' THEN 'OTHER' ELSE 'UNSPECIFIED' END)::"MemberGender";
ALTER TABLE "Member" ALTER COLUMN "gender" SET DEFAULT 'UNSPECIFIED';

CREATE TABLE "DietPlan" (
  "id" TEXT NOT NULL, "gymId" TEXT NOT NULL, "memberId" TEXT NOT NULL, "createdById" TEXT NOT NULL,
  "source" "DietPlanSource" NOT NULL DEFAULT 'MANUAL', "mlModelVersion" TEXT,
  "dailyCalories" INTEGER NOT NULL, "proteinGrams" INTEGER NOT NULL, "carbsGrams" INTEGER NOT NULL,
  "fatGrams" INTEGER NOT NULL, "mealsJson" JSONB NOT NULL, "notes" TEXT, "isActive" BOOLEAN NOT NULL DEFAULT TRUE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "DietPlan_pkey" PRIMARY KEY ("id"), CONSTRAINT "DietPlan_gymId_fkey" FOREIGN KEY ("gymId") REFERENCES "Gym"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "DietPlan_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "Member"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "DietPlan_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "DietPlan_gymId_memberId_createdAt_idx" ON "DietPlan"("gymId","memberId","createdAt");
CREATE INDEX "DietPlan_gymId_memberId_isActive_idx" ON "DietPlan"("gymId","memberId","isActive");

CREATE TABLE "OnboardingMilestone" (
  "id" TEXT NOT NULL, "gymId" TEXT NOT NULL, "memberId" TEXT NOT NULL, "dayNumber" INTEGER NOT NULL,
  "title" TEXT NOT NULL, "description" TEXT NOT NULL, "dueDate" TIMESTAMP(3) NOT NULL,
  "status" "OnboardingStatus" NOT NULL DEFAULT 'PENDING', "completedAt" TIMESTAMP(3), "completedById" TEXT,
  "notes" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "OnboardingMilestone_pkey" PRIMARY KEY ("id"), CONSTRAINT "OnboardingMilestone_gymId_fkey" FOREIGN KEY ("gymId") REFERENCES "Gym"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "OnboardingMilestone_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "Member"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "OnboardingMilestone_completedById_fkey" FOREIGN KEY ("completedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "OnboardingMilestone_memberId_dayNumber_key" UNIQUE ("memberId","dayNumber")
);
CREATE INDEX "OnboardingMilestone_gymId_status_dueDate_idx" ON "OnboardingMilestone"("gymId","status","dueDate");
CREATE INDEX "OnboardingMilestone_gymId_memberId_dayNumber_idx" ON "OnboardingMilestone"("gymId","memberId","dayNumber");

CREATE TABLE "PosItem" (
  "id" TEXT NOT NULL, "gymId" TEXT NOT NULL, "name" TEXT NOT NULL, "category" TEXT NOT NULL, "unitPrice" DOUBLE PRECISION NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT TRUE, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PosItem_pkey" PRIMARY KEY ("id"), CONSTRAINT "PosItem_gymId_fkey" FOREIGN KEY ("gymId") REFERENCES "Gym"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "PosItem_gymId_isActive_idx" ON "PosItem"("gymId","isActive");
CREATE TABLE "PosSale" (
  "id" TEXT NOT NULL, "gymId" TEXT NOT NULL, "itemId" TEXT, "itemName" TEXT NOT NULL, "category" TEXT, "quantity" INTEGER NOT NULL DEFAULT 1,
  "unitPrice" DOUBLE PRECISION NOT NULL, "totalAmount" DOUBLE PRECISION NOT NULL, "paymentMode" "PosPaymentMode" NOT NULL,
  "soldById" TEXT NOT NULL, "soldAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "idempotencyKey" TEXT NOT NULL,
  "isReversed" BOOLEAN NOT NULL DEFAULT FALSE, "reversedAt" TIMESTAMP(3), "reversedById" TEXT, "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PosSale_pkey" PRIMARY KEY ("id"), CONSTRAINT "PosSale_gymId_fkey" FOREIGN KEY ("gymId") REFERENCES "Gym"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PosSale_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "PosItem"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "PosSale_soldById_fkey" FOREIGN KEY ("soldById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PosSale_reversedById_fkey" FOREIGN KEY ("reversedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "PosSale_gymId_idempotencyKey_key" UNIQUE ("gymId","idempotencyKey")
);
CREATE INDEX "PosSale_gymId_soldAt_idx" ON "PosSale"("gymId","soldAt");
CREATE INDEX "PosSale_gymId_paymentMode_isReversed_soldAt_idx" ON "PosSale"("gymId","paymentMode","isReversed","soldAt");

CREATE TABLE "AmenityCreditBalance" (
  "id" TEXT NOT NULL, "gymId" TEXT NOT NULL, "memberId" TEXT NOT NULL, "amenityType" TEXT NOT NULL,
  "remainingCredits" INTEGER NOT NULL DEFAULT 0, "expiresAt" TIMESTAMP(3), "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AmenityCreditBalance_pkey" PRIMARY KEY ("id"), CONSTRAINT "AmenityCreditBalance_gymId_fkey" FOREIGN KEY ("gymId") REFERENCES "Gym"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "AmenityCreditBalance_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "Member"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "AmenityCreditBalance_gymId_memberId_amenityType_key" UNIQUE ("gymId","memberId","amenityType")
);
CREATE INDEX "AmenityCreditBalance_gymId_memberId_idx" ON "AmenityCreditBalance"("gymId","memberId");
CREATE TABLE "AmenityUsageLog" (
  "id" TEXT NOT NULL, "gymId" TEXT NOT NULL, "memberId" TEXT NOT NULL, "amenityType" TEXT NOT NULL, "delta" INTEGER NOT NULL,
  "recordedById" TEXT NOT NULL, "notes" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AmenityUsageLog_pkey" PRIMARY KEY ("id"), CONSTRAINT "AmenityUsageLog_gymId_fkey" FOREIGN KEY ("gymId") REFERENCES "Gym"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "AmenityUsageLog_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "Member"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "AmenityUsageLog_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "AmenityUsageLog_gymId_memberId_createdAt_idx" ON "AmenityUsageLog"("gymId","memberId","createdAt");

CREATE TABLE "GymSlot" (
  "id" TEXT NOT NULL, "gymId" TEXT NOT NULL, "name" TEXT NOT NULL, "startMinuteIst" INTEGER NOT NULL, "endMinuteIst" INTEGER NOT NULL,
  "maxCapacity" INTEGER NOT NULL, "ladiesOnly" BOOLEAN NOT NULL DEFAULT FALSE, "isActive" BOOLEAN NOT NULL DEFAULT TRUE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "GymSlot_pkey" PRIMARY KEY ("id"), CONSTRAINT "GymSlot_gymId_fkey" FOREIGN KEY ("gymId") REFERENCES "Gym"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "GymSlot_gymId_isActive_idx" ON "GymSlot"("gymId","isActive");
CREATE INDEX "Member_gymId_assignedSlotId_idx" ON "Member"("gymId","assignedSlotId");
ALTER TABLE "Member" ADD CONSTRAINT "Member_assignedSlotId_fkey" FOREIGN KEY ("assignedSlotId") REFERENCES "GymSlot"("id") ON DELETE SET NULL ON UPDATE CASCADE;
