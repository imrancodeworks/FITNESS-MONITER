-- PT billing: payments can settle a personal-training package (no allocations).

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "ptPackageId" TEXT;

-- CreateIndex
CREATE INDEX "Payment_ptPackageId_idx" ON "Payment"("ptPackageId");

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_ptPackageId_fkey" FOREIGN KEY ("ptPackageId") REFERENCES "PersonalTrainingSession"("id") ON DELETE SET NULL ON UPDATE CASCADE;

