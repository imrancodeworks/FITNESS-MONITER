-- CreateTable
CREATE TABLE "RetentionFollowUp" (
    "id" TEXT NOT NULL,
    "gymId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "channel" TEXT NOT NULL DEFAULT 'WHATSAPP',
    "notes" TEXT,
    "outcome" TEXT,
    "followedUpAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RetentionFollowUp_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RetentionFollowUp_gymId_memberId_followedUpAt_idx" ON "RetentionFollowUp"("gymId", "memberId", "followedUpAt");

-- CreateIndex
CREATE INDEX "RetentionFollowUp_gymId_followedUpAt_idx" ON "RetentionFollowUp"("gymId", "followedUpAt");

-- CreateIndex
CREATE INDEX "RetentionFollowUp_gymId_type_followedUpAt_idx" ON "RetentionFollowUp"("gymId", "type", "followedUpAt");

-- AddForeignKey
ALTER TABLE "RetentionFollowUp" ADD CONSTRAINT "RetentionFollowUp_gymId_fkey" FOREIGN KEY ("gymId") REFERENCES "Gym"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RetentionFollowUp" ADD CONSTRAINT "RetentionFollowUp_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "Member"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RetentionFollowUp" ADD CONSTRAINT "RetentionFollowUp_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
