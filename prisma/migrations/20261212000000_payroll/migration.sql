-- Fixed monthly salary for staff logins, and one payroll record per employee per month.
ALTER TABLE "User" ADD COLUMN "monthlySalary" DOUBLE PRECISION NOT NULL DEFAULT 0;

CREATE TABLE "PayrollPayment" (
    "id" TEXT NOT NULL,
    "gymId" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "payeeType" TEXT NOT NULL,
    "payeeId" TEXT NOT NULL,
    "payeeName" TEXT NOT NULL,
    "baseSalary" DOUBLE PRECISION NOT NULL,
    "commission" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "bonus" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "bonusNote" TEXT,
    "totalAmount" DOUBLE PRECISION NOT NULL,
    "paymentMode" "ExpensePaymentMode" NOT NULL,
    "paidById" TEXT NOT NULL,
    "paidAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PayrollPayment_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PayrollPayment_gymId_month_payeeType_payeeId_key" ON "PayrollPayment"("gymId", "month", "payeeType", "payeeId");

ALTER TABLE "PayrollPayment" ADD CONSTRAINT "PayrollPayment_gymId_fkey" FOREIGN KEY ("gymId") REFERENCES "Gym"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
