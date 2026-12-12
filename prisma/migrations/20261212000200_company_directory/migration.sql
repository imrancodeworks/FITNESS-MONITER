-- Which company schema a login email belongs to. Only the shared (public) copy is used.
CREATE TABLE "CompanyLogin" (
    "email" TEXT NOT NULL,
    "companySchema" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CompanyLogin_pkey" PRIMARY KEY ("email")
);
CREATE INDEX "CompanyLogin_companySchema_idx" ON "CompanyLogin"("companySchema");
