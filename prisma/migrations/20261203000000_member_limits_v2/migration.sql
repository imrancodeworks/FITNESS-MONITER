-- Member / staff limit pricing review (data-only, no schema change).
-- Old defaults: Starter 250 / Growth 600 / Enterprise unlimited (NULL); staff 3 / 10 / unlimited.
-- New defaults: members 50 / 150 / 500, staff 3 / 10 / 25. Only rows still on the OLD defaults are moved,
-- so any custom Super-Admin limit already set on a gym is preserved.
UPDATE "Gym" SET "maxActiveMembers" = 50  WHERE "planTier" = 'STARTER'    AND ("maxActiveMembers" IS NULL OR "maxActiveMembers" = 250);
UPDATE "Gym" SET "maxActiveMembers" = 150 WHERE "planTier" = 'GROWTH_PRO' AND ("maxActiveMembers" IS NULL OR "maxActiveMembers" = 600);
UPDATE "Gym" SET "maxActiveMembers" = 500 WHERE "planTier" = 'ENTERPRISE' AND "maxActiveMembers" IS NULL;
UPDATE "Gym" SET "maxStaffUsers" = 3  WHERE "planTier" = 'STARTER'    AND "maxStaffUsers" IS NULL;
UPDATE "Gym" SET "maxStaffUsers" = 10 WHERE "planTier" = 'GROWTH_PRO' AND "maxStaffUsers" IS NULL;
UPDATE "Gym" SET "maxStaffUsers" = 25 WHERE "planTier" = 'ENTERPRISE' AND "maxStaffUsers" IS NULL;
