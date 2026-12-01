-- Comments on community posts. Each comment goes through basic checks (slurs, links), then Jev
-- (TypeSafe AI), which publishes it, holds it for an admin, or turns it down. Turned-down
-- comments are kept, with their scores in `moderation`, so the thresholds can be re-tuned.
--
-- Replies are one level deep: `parent_id` always points at a top-level comment.
--
-- Additive only: the previous code ignores the new tables and column.
CREATE TABLE IF NOT EXISTS "vexilo_post_comment" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "post_id" uuid NOT NULL REFERENCES "vexilo_saved_flag"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL REFERENCES "vexilo_user"("id") ON DELETE CASCADE,
  "parent_id" uuid REFERENCES "vexilo_post_comment"("id") ON DELETE CASCADE,
  "body" text NOT NULL,
  -- published | held | rejected | removed | deleted
  "status" varchar(16) NOT NULL,
  "moderation" jsonb,
  "reports" integer NOT NULL DEFAULT 0,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "reviewed_at" timestamp,
  "reviewed_by" uuid REFERENCES "vexilo_user"("id") ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS "post_comment_post_idx" ON "vexilo_post_comment" ("post_id", "created_at");
CREATE INDEX IF NOT EXISTS "post_comment_status_idx" ON "vexilo_post_comment" ("status", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "post_comment_user_idx" ON "vexilo_post_comment" ("user_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "post_comment_reported_idx" ON "vexilo_post_comment" ("created_at" DESC) WHERE "reports" > 0;

CREATE TABLE IF NOT EXISTS "vexilo_comment_report" (
  "user_id" uuid NOT NULL REFERENCES "vexilo_user"("id") ON DELETE CASCADE,
  "comment_id" uuid NOT NULL REFERENCES "vexilo_post_comment"("id") ON DELETE CASCADE,
  "reason" varchar(32) NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL,
  PRIMARY KEY ("user_id", "comment_id")
);

-- Published comments, kept on the post so cards don't count rows.
ALTER TABLE "vexilo_saved_flag" ADD COLUMN IF NOT EXISTS "comments" integer NOT NULL DEFAULT 0;
