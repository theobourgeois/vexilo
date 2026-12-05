-- Emblems favorited by signed-in users in the flag editor, shown under the Favorites filter.
-- Additive only: the previous code ignores the new table.
CREATE TABLE IF NOT EXISTS "vexilo_emblem_favorite" (
  "user_id" uuid NOT NULL REFERENCES "vexilo_user"("id") ON DELETE CASCADE,
  "emblem_id" uuid NOT NULL REFERENCES "vexilo_flag_emblem"("id") ON DELETE CASCADE,
  "created_at" timestamp DEFAULT now() NOT NULL,
  PRIMARY KEY ("user_id", "emblem_id")
);
CREATE INDEX IF NOT EXISTS "emblem_favorite_user_idx" ON "vexilo_emblem_favorite" ("user_id", "created_at" DESC);
