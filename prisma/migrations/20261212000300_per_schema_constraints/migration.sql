-- Earlier migrations skipped these when another schema already had a constraint of the same name.
-- Company schemas need their own copy; where it already exists (the shared schema) nothing happens.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Member_referredByMemberId_fkey' AND connamespace = current_schema()::regnamespace) THEN
    ALTER TABLE "Member" ADD CONSTRAINT "Member_referredByMemberId_fkey"
    FOREIGN KEY ("referredByMemberId") REFERENCES "Member"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'InstagramPost_gymId_fkey' AND connamespace = current_schema()::regnamespace) THEN
    ALTER TABLE "InstagramPost" ADD CONSTRAINT "InstagramPost_gymId_fkey"
    FOREIGN KEY ("gymId") REFERENCES "Gym"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Lead_instagramPostId_fkey' AND connamespace = current_schema()::regnamespace) THEN
    ALTER TABLE "Lead" ADD CONSTRAINT "Lead_instagramPostId_fkey"
    FOREIGN KEY ("instagramPostId") REFERENCES "InstagramPost"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
