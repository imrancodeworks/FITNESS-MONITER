-- One row per company schema. claimedAt NULL = prepared and waiting; retiredAt set = merged into a chain.
CREATE TABLE "Company" (
    "schema" TEXT NOT NULL,
    "claimedAt" TIMESTAMP(3),
    "retiredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Company_pkey" PRIMARY KEY ("schema")
);
