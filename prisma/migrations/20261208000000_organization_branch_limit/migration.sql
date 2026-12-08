-- Platform-set branch cap per gym chain; NULL = derive from the branches' plan tiers.
ALTER TABLE "Organization" ADD COLUMN "maxBranches" INTEGER;
ALTER TABLE "Organization" ADD CONSTRAINT "Organization_maxBranches_positive" CHECK ("maxBranches" IS NULL OR "maxBranches" BETWEEN 1 AND 500);
