-- Phase 3: biometric hardware (eSSL/ZKTeco ADMS), turnstile access control,
-- kiosk check-ins and member-submitted UTR claims. Additive and backward compatible:
-- existing attendance rows default to MANUAL / IN / ALLOWED.

-- AlterTable
ALTER TABLE "Member" ADD COLUMN     "accessCardNo" TEXT,
ADD COLUMN     "accessStatus" TEXT NOT NULL DEFAULT 'ACTIVE',
ADD COLUMN     "biometricId" TEXT;

-- AlterTable
ALTER TABLE "Attendance" ADD COLUMN     "checkInType" TEXT NOT NULL DEFAULT 'MANUAL',
ADD COLUMN     "deviceSerial" TEXT,
ADD COLUMN     "externalId" TEXT,
ADD COLUMN     "punchDirection" TEXT NOT NULL DEFAULT 'IN',
ADD COLUMN     "verifiedStatus" TEXT NOT NULL DEFAULT 'ALLOWED';

-- CreateTable
CREATE TABLE "BiometricDevice" (
    "id" TEXT NOT NULL,
    "gymId" TEXT NOT NULL,
    "serialNumber" TEXT NOT NULL,
    "deviceName" TEXT NOT NULL,
    "deviceModel" TEXT,
    "ipAddress" TEXT,
    "lastHeartbeatAt" TIMESTAMP(3),
    "secretKey" TEXT,
    "isEnabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BiometricDevice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DeviceCommand" (
    "id" SERIAL NOT NULL,
    "gymId" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "memberId" TEXT,
    "command" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "returnCode" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "DeviceCommand_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentClaim" (
    "id" TEXT NOT NULL,
    "gymId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "membershipId" TEXT NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "utr" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "paymentId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewedAt" TIMESTAMP(3),

    CONSTRAINT "PaymentClaim_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BiometricDevice_serialNumber_key" ON "BiometricDevice"("serialNumber");

-- CreateIndex
CREATE INDEX "BiometricDevice_gymId_idx" ON "BiometricDevice"("gymId");

-- CreateIndex
CREATE INDEX "DeviceCommand_deviceId_status_idx" ON "DeviceCommand"("deviceId", "status");

-- CreateIndex
CREATE INDEX "PaymentClaim_gymId_status_idx" ON "PaymentClaim"("gymId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentClaim_gymId_utr_key" ON "PaymentClaim"("gymId", "utr");

-- CreateIndex
CREATE UNIQUE INDEX "Member_gymId_biometricId_key" ON "Member"("gymId", "biometricId");

-- CreateIndex
CREATE UNIQUE INDEX "Member_gymId_accessCardNo_key" ON "Member"("gymId", "accessCardNo");

-- CreateIndex
CREATE INDEX "Attendance_gymId_verifiedStatus_checkIn_idx" ON "Attendance"("gymId", "verifiedStatus", "checkIn");

-- CreateIndex
CREATE INDEX "Attendance_memberId_checkIn_idx" ON "Attendance"("memberId", "checkIn");

-- CreateIndex
CREATE UNIQUE INDEX "Attendance_gymId_externalId_key" ON "Attendance"("gymId", "externalId");

-- AddForeignKey
ALTER TABLE "BiometricDevice" ADD CONSTRAINT "BiometricDevice_gymId_fkey" FOREIGN KEY ("gymId") REFERENCES "Gym"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeviceCommand" ADD CONSTRAINT "DeviceCommand_gymId_fkey" FOREIGN KEY ("gymId") REFERENCES "Gym"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeviceCommand" ADD CONSTRAINT "DeviceCommand_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "BiometricDevice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentClaim" ADD CONSTRAINT "PaymentClaim_gymId_fkey" FOREIGN KEY ("gymId") REFERENCES "Gym"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentClaim" ADD CONSTRAINT "PaymentClaim_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "Member"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Guard the string-valued status columns (Prisma models them as String).
ALTER TABLE "Member" ADD CONSTRAINT "Member_accessStatus_check"
    CHECK ("accessStatus" IN ('ACTIVE', 'SUSPENDED', 'LOCKED_OUT'));
ALTER TABLE "Attendance" ADD CONSTRAINT "Attendance_checkInType_check"
    CHECK ("checkInType" IN ('MANUAL', 'BIOMETRIC', 'KIOSK_QR', 'MOBILE_SCAN'));
ALTER TABLE "Attendance" ADD CONSTRAINT "Attendance_punchDirection_check"
    CHECK ("punchDirection" IN ('IN', 'OUT'));
ALTER TABLE "Attendance" ADD CONSTRAINT "Attendance_verifiedStatus_check"
    CHECK ("verifiedStatus" IN ('ALLOWED', 'REJECTED_UNPAID', 'REJECTED_EXPIRED', 'REJECTED_INACTIVE'));
ALTER TABLE "DeviceCommand" ADD CONSTRAINT "DeviceCommand_status_check"
    CHECK ("status" IN ('PENDING', 'SENT', 'SUCCESS', 'FAILED', 'CANCELLED'));
ALTER TABLE "PaymentClaim" ADD CONSTRAINT "PaymentClaim_status_check"
    CHECK ("status" IN ('PENDING', 'VERIFIED', 'REJECTED'));
