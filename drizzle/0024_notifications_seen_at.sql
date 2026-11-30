-- Contest news in the bell (entries open, voting open, results, you won) is worked out from the
-- contests table rather than written out for every account. This records when each person last
-- opened the bell, so news from before then shows as read.
--
-- Additive only: the previous code ignores the column.
ALTER TABLE "vexilo_user" ADD COLUMN IF NOT EXISTS "notifications_seen_at" timestamp;
