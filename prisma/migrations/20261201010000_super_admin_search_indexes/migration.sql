CREATE INDEX "Gym_name_pattern_idx" ON "Gym" ("name" text_pattern_ops);
CREATE INDEX "Gym_slug_pattern_idx" ON "Gym" ("slug" text_pattern_ops);
