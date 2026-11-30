CREATE TYPE "ExpenseCategory" AS ENUM ('RENT','ELECTRICITY_UTILITIES','STAFF_SALARY','EQUIPMENT_MAINTENANCE','POS_INVENTORY','MARKETING_ADS','CLEANING_SUPPLIES','OTHER');
CREATE TYPE "ExpensePaymentMode" AS ENUM ('CASH','UPI','BANK_TRANSFER','CARD');

CREATE TABLE "GymExpense" (
  "id" TEXT NOT NULL,
  "gymId" TEXT NOT NULL,
  "category" "ExpenseCategory" NOT NULL,
  "title" TEXT NOT NULL,
  "amount" DOUBLE PRECISION NOT NULL,
  "paymentMode" "ExpensePaymentMode" NOT NULL,
  "expenseDate" TIMESTAMP(3) NOT NULL,
  "isRecurringMonthly" BOOLEAN NOT NULL DEFAULT FALSE,
  "notes" TEXT,
  "recordedById" TEXT NOT NULL,
  "isReversed" BOOLEAN NOT NULL DEFAULT FALSE,
  "reversedAt" TIMESTAMP(3),
  "reversedById" TEXT,
  "idempotencyKey" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "GymExpense_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "GymExpense_gymId_fkey" FOREIGN KEY ("gymId") REFERENCES "Gym"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "GymExpense_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "GymExpense_reversedById_fkey" FOREIGN KEY ("reversedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "GymExpense_amount_check" CHECK ("amount" > 0)
);
CREATE UNIQUE INDEX "GymExpense_gymId_idempotencyKey_key" ON "GymExpense"("gymId", "idempotencyKey");
CREATE INDEX "GymExpense_gymId_expenseDate_idx" ON "GymExpense"("gymId", "expenseDate");
CREATE INDEX "GymExpense_gymId_category_expenseDate_idx" ON "GymExpense"("gymId", "category", "expenseDate");
CREATE INDEX "GymExpense_gymId_isReversed_expenseDate_idx" ON "GymExpense"("gymId", "isReversed", "expenseDate");
