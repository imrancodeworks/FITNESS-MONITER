-- Part-month and daily-rate pay, cash paid out at day close, unused days carried into a renewal.
ALTER TABLE "User" ADD COLUMN "payType" TEXT NOT NULL DEFAULT 'MONTHLY', ADD COLUMN "dailyRate" DOUBLE PRECISION NOT NULL DEFAULT 0, ADD COLUMN "joinedOn" TIMESTAMP(3), ADD COLUMN "leftOn" TIMESTAMP(3);
ALTER TABLE "Trainer" ADD COLUMN "payType" TEXT NOT NULL DEFAULT 'MONTHLY', ADD COLUMN "dailyRate" DOUBLE PRECISION NOT NULL DEFAULT 0, ADD COLUMN "joinedOn" TIMESTAMP(3), ADD COLUMN "leftOn" TIMESTAMP(3);
ALTER TABLE "PayrollPayment" ADD COLUMN "daysPaid" INTEGER;
ALTER TABLE "CashDrawerClose" ADD COLUMN "cashPaidOut" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "Membership" ADD COLUMN "carriedDays" INTEGER NOT NULL DEFAULT 0;

-- The database itself refuses impossible money and dates. NOT VALID: rows already there are left
-- alone, every new or changed row is checked.
ALTER TABLE "User" ADD CONSTRAINT "User_pay_check" CHECK ("payType" IN ('MONTHLY','DAILY') AND "dailyRate" >= 0 AND "monthlySalary" >= 0) NOT VALID;
ALTER TABLE "Trainer" ADD CONSTRAINT "Trainer_pay_check" CHECK ("payType" IN ('MONTHLY','DAILY') AND "dailyRate" >= 0 AND "baseMonthlySalary" >= 0 AND "ptCommissionPercent" BETWEEN 0 AND 100) NOT VALID;
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_values_check" CHECK ("fee" >= 0 AND COALESCE("admissionFee", 0) >= 0 AND COALESCE("discount", 0) >= 0 AND "carriedDays" >= 0 AND "endDate" >= "startDate") NOT VALID;
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_amount_check" CHECK ("amount" >= 0) NOT VALID;
ALTER TABLE "PaymentAllocation" ADD CONSTRAINT "PaymentAllocation_amount_check" CHECK ("amount" >= 0) NOT VALID;
ALTER TABLE "PosSale" ADD CONSTRAINT "PosSale_values_check" CHECK ("quantity" > 0 AND "unitPrice" >= 0 AND "totalAmount" >= 0) NOT VALID;
ALTER TABLE "PayrollPayment" ADD CONSTRAINT "PayrollPayment_values_check" CHECK ("baseSalary" >= 0 AND "commission" >= 0 AND "bonus" >= 0 AND "totalAmount" >= 0) NOT VALID;
ALTER TABLE "AmenityCreditBalance" ADD CONSTRAINT "AmenityCreditBalance_check" CHECK ("remainingCredits" >= 0) NOT VALID;
ALTER TABLE "PersonalTrainingSession" ADD CONSTRAINT "PersonalTrainingSession_values_check" CHECK ("packageFee" >= 0 AND "totalSessions" > 0 AND "completedSessions" BETWEEN 0 AND "totalSessions") NOT VALID;

-- A branch's money and plans can only point at that same branch's members, plans and trainers.
ALTER TABLE "Member" ADD CONSTRAINT "Member_id_gymId_key" UNIQUE ("id", "gymId");
ALTER TABLE "MembershipPlan" ADD CONSTRAINT "MembershipPlan_id_gymId_key" UNIQUE ("id", "gymId");
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_id_gymId_key" UNIQUE ("id", "gymId");
ALTER TABLE "Trainer" ADD CONSTRAINT "Trainer_id_gymId_key" UNIQUE ("id", "gymId");
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_member_same_gym" FOREIGN KEY ("memberId", "gymId") REFERENCES "Member" ("id", "gymId") NOT VALID;
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_plan_same_gym" FOREIGN KEY ("planId", "gymId") REFERENCES "MembershipPlan" ("id", "gymId") NOT VALID;
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_member_same_gym" FOREIGN KEY ("memberId", "gymId") REFERENCES "Member" ("id", "gymId") NOT VALID;
ALTER TABLE "MembershipFreeze" ADD CONSTRAINT "MembershipFreeze_membership_same_gym" FOREIGN KEY ("membershipId", "gymId") REFERENCES "Membership" ("id", "gymId") NOT VALID;
ALTER TABLE "PersonalTrainingSession" ADD CONSTRAINT "PersonalTrainingSession_member_same_gym" FOREIGN KEY ("memberId", "gymId") REFERENCES "Member" ("id", "gymId") NOT VALID;
ALTER TABLE "PersonalTrainingSession" ADD CONSTRAINT "PersonalTrainingSession_trainer_same_gym" FOREIGN KEY ("trainerId", "gymId") REFERENCES "Trainer" ("id", "gymId") NOT VALID;
