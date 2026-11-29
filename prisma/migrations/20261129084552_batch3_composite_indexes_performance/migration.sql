-- DropIndex
DROP INDEX "BiometricDevice_gymId_idx";

-- DropIndex
DROP INDEX "Member_gymId_idx";

-- DropIndex
DROP INDEX "Membership_gymId_idx";

-- DropIndex
DROP INDEX "MembershipPlan_gymId_idx";

-- DropIndex
DROP INDEX "Payment_gymId_date_idx";

-- DropIndex
DROP INDEX "Payment_gymId_idx";

-- DropIndex
DROP INDEX "Trainer_gymId_idx";

-- DropIndex
DROP INDEX "User_gymId_idx";

-- CreateIndex
CREATE INDEX "Attendance_gymId_checkIn_idx" ON "Attendance"("gymId", "checkIn");

-- CreateIndex
CREATE INDEX "Attendance_gymId_memberId_checkIn_idx" ON "Attendance"("gymId", "memberId", "checkIn");

-- CreateIndex
CREATE INDEX "AuditLog_createdAt_idx" ON "AuditLog"("createdAt");

-- CreateIndex
CREATE INDEX "BiometricDevice_gymId_isEnabled_idx" ON "BiometricDevice"("gymId", "isEnabled");

-- CreateIndex
CREATE INDEX "JobRun_status_startedAt_idx" ON "JobRun"("status", "startedAt");

-- CreateIndex
CREATE INDEX "Lead_gymId_createdAt_idx" ON "Lead"("gymId", "createdAt");

-- CreateIndex
CREATE INDEX "Member_gymId_isArchived_createdAt_idx" ON "Member"("gymId", "isArchived", "createdAt");

-- CreateIndex
CREATE INDEX "Member_gymId_accessStatus_idx" ON "Member"("gymId", "accessStatus");

-- CreateIndex
CREATE INDEX "Member_gymId_createdAt_idx" ON "Member"("gymId", "createdAt");

-- CreateIndex
CREATE INDEX "MemberOtp_expiresAt_idx" ON "MemberOtp"("expiresAt");

-- CreateIndex
CREATE INDEX "Membership_gymId_endDate_idx" ON "Membership"("gymId", "endDate");

-- CreateIndex
CREATE INDEX "Membership_gymId_memberId_endDate_idx" ON "Membership"("gymId", "memberId", "endDate");

-- CreateIndex
CREATE INDEX "Membership_gymId_startDate_idx" ON "Membership"("gymId", "startDate");

-- CreateIndex
CREATE INDEX "MembershipPlan_gymId_isActive_idx" ON "MembershipPlan"("gymId", "isActive");

-- CreateIndex
CREATE INDEX "Payment_gymId_isReversed_createdAt_idx" ON "Payment"("gymId", "isReversed", "createdAt");

-- CreateIndex
CREATE INDEX "Payment_gymId_isReversed_date_idx" ON "Payment"("gymId", "isReversed", "date");

-- CreateIndex
CREATE INDEX "Payment_gymId_memberId_createdAt_idx" ON "Payment"("gymId", "memberId", "createdAt");

-- CreateIndex
CREATE INDEX "PaymentAllocation_paymentId_idx" ON "PaymentAllocation"("paymentId");

-- CreateIndex
CREATE INDEX "PaymentAllocation_membershipId_idx" ON "PaymentAllocation"("membershipId");

-- CreateIndex
CREATE INDEX "PersonalTrainingSession_gymId_memberId_idx" ON "PersonalTrainingSession"("gymId", "memberId");

-- CreateIndex
CREATE INDEX "Trainer_gymId_isActive_idx" ON "Trainer"("gymId", "isActive");

-- CreateIndex
CREATE INDEX "User_gymId_isActive_idx" ON "User"("gymId", "isActive");
