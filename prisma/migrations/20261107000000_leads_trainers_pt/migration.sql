-- Phase 4: lead CRM, trainers, PT packages and per-session commission log.

-- CreateEnum
CREATE TYPE "LeadSource" AS ENUM ('WALK_IN', 'INSTAGRAM_AD', 'GOOGLE_MAPS', 'MEMBER_REFERRAL', 'OTHER');

-- CreateEnum
CREATE TYPE "LeadStatus" AS ENUM ('NEW', 'CONTACTED', 'TRIAL_SCHEDULED', 'TRIAL_ATTENDED', 'WON', 'LOST');

-- CreateTable
CREATE TABLE "Lead" (
    "id" TEXT NOT NULL,
    "gymId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "email" TEXT,
    "source" "LeadSource" NOT NULL DEFAULT 'WALK_IN',
    "status" "LeadStatus" NOT NULL DEFAULT 'NEW',
    "fitnessGoal" TEXT,
    "budget" DOUBLE PRECISION,
    "notes" TEXT,
    "assignedTrainerId" TEXT,
    "trialDate" TIMESTAMP(3),
    "trialAttended" BOOLEAN NOT NULL DEFAULT false,
    "lostReason" TEXT,
    "convertedMemberId" TEXT,
    "lastContactedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Lead_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Trainer" (
    "id" TEXT NOT NULL,
    "gymId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "email" TEXT,
    "specialization" TEXT,
    "baseMonthlySalary" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "ptCommissionPercent" DOUBLE PRECISION NOT NULL DEFAULT 20,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Trainer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PersonalTrainingSession" (
    "id" TEXT NOT NULL,
    "gymId" TEXT NOT NULL,
    "trainerId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "totalSessions" INTEGER NOT NULL,
    "completedSessions" INTEGER NOT NULL DEFAULT 0,
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3) NOT NULL,
    "packageFee" DOUBLE PRECISION NOT NULL,
    "trainerCommissionAmount" DOUBLE PRECISION NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PersonalTrainingSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PTSessionLog" (
    "id" TEXT NOT NULL,
    "gymId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "trainerId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "sessionNumber" INTEGER NOT NULL,
    "commissionAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "sessionDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "notes" TEXT,

    CONSTRAINT "PTSessionLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Lead_convertedMemberId_key" ON "Lead"("convertedMemberId");

-- CreateIndex
CREATE INDEX "Lead_gymId_status_idx" ON "Lead"("gymId", "status");

-- CreateIndex
CREATE INDEX "Lead_gymId_phone_idx" ON "Lead"("gymId", "phone");

-- CreateIndex
CREATE INDEX "Lead_gymId_trialDate_idx" ON "Lead"("gymId", "trialDate");

-- CreateIndex
CREATE INDEX "Trainer_gymId_idx" ON "Trainer"("gymId");

-- CreateIndex
CREATE INDEX "PersonalTrainingSession_gymId_status_idx" ON "PersonalTrainingSession"("gymId", "status");

-- CreateIndex
CREATE INDEX "PersonalTrainingSession_trainerId_startDate_idx" ON "PersonalTrainingSession"("trainerId", "startDate");

-- CreateIndex
CREATE INDEX "PTSessionLog_gymId_sessionDate_idx" ON "PTSessionLog"("gymId", "sessionDate");

-- CreateIndex
CREATE INDEX "PTSessionLog_trainerId_sessionDate_idx" ON "PTSessionLog"("trainerId", "sessionDate");

-- CreateIndex
CREATE UNIQUE INDEX "PTSessionLog_sessionId_sessionNumber_key" ON "PTSessionLog"("sessionId", "sessionNumber");

-- AddForeignKey
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_gymId_fkey" FOREIGN KEY ("gymId") REFERENCES "Gym"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_assignedTrainerId_fkey" FOREIGN KEY ("assignedTrainerId") REFERENCES "Trainer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_convertedMemberId_fkey" FOREIGN KEY ("convertedMemberId") REFERENCES "Member"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Trainer" ADD CONSTRAINT "Trainer_gymId_fkey" FOREIGN KEY ("gymId") REFERENCES "Gym"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PersonalTrainingSession" ADD CONSTRAINT "PersonalTrainingSession_gymId_fkey" FOREIGN KEY ("gymId") REFERENCES "Gym"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PersonalTrainingSession" ADD CONSTRAINT "PersonalTrainingSession_trainerId_fkey" FOREIGN KEY ("trainerId") REFERENCES "Trainer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PersonalTrainingSession" ADD CONSTRAINT "PersonalTrainingSession_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "Member"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PTSessionLog" ADD CONSTRAINT "PTSessionLog_gymId_fkey" FOREIGN KEY ("gymId") REFERENCES "Gym"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PTSessionLog" ADD CONSTRAINT "PTSessionLog_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "PersonalTrainingSession"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PTSessionLog" ADD CONSTRAINT "PTSessionLog_trainerId_fkey" FOREIGN KEY ("trainerId") REFERENCES "Trainer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PTSessionLog" ADD CONSTRAINT "PTSessionLog_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "Member"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "PersonalTrainingSession" ADD CONSTRAINT "PersonalTrainingSession_status_check"
    CHECK ("status" IN ('ACTIVE', 'COMPLETED', 'CANCELLED'));
ALTER TABLE "PersonalTrainingSession" ADD CONSTRAINT "PersonalTrainingSession_sessions_check"
    CHECK ("totalSessions" > 0 AND "completedSessions" >= 0 AND "completedSessions" <= "totalSessions");
ALTER TABLE "Trainer" ADD CONSTRAINT "Trainer_ptCommissionPercent_check"
    CHECK ("ptCommissionPercent" >= 0 AND "ptCommissionPercent" <= 100);
