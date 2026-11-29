-- CreateTable
CREATE TABLE "CashDrawerClose" (
    "id" TEXT NOT NULL,
    "gymId" TEXT NOT NULL,
    "closedById" TEXT NOT NULL,
    "shiftDateIst" TEXT NOT NULL,
    "windowStart" TIMESTAMP(3) NOT NULL,
    "windowEnd" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "countedCash" DOUBLE PRECISION NOT NULL,
    "expectedCash" DOUBLE PRECISION NOT NULL,
    "variance" DOUBLE PRECISION NOT NULL,
    "notes" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "closedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CashDrawerClose_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CashDrawerClose_gymId_idempotencyKey_key" ON "CashDrawerClose"("gymId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "CashDrawerClose_gymId_closedAt_idx" ON "CashDrawerClose"("gymId", "closedAt");

-- CreateIndex
CREATE INDEX "CashDrawerClose_gymId_shiftDateIst_idx" ON "CashDrawerClose"("gymId", "shiftDateIst");

-- AddForeignKey
ALTER TABLE "CashDrawerClose" ADD CONSTRAINT "CashDrawerClose_gymId_fkey" FOREIGN KEY ("gymId") REFERENCES "Gym"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashDrawerClose" ADD CONSTRAINT "CashDrawerClose_closedById_fkey" FOREIGN KEY ("closedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
