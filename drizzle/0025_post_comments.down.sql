ALTER TABLE "vexilo_saved_flag" DROP COLUMN IF EXISTS "comments";
DROP TABLE IF EXISTS "vexilo_comment_report";
DROP TABLE IF EXISTS "vexilo_post_comment";
DELETE FROM "vexilo_notification" WHERE "type" IN ('comment', 'reply');
