-- Remove server-managed helpers and their queued work.
ALTER TABLE "agent_helpers" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE "agent_helpers" CASCADE;--> statement-breakpoint
DELETE FROM "agent_work_items" WHERE "source" IN ('helper_task', 'helper_result');--> statement-breakpoint
DELETE FROM "agent_sessions" WHERE "kind" = 'helper';--> statement-breakpoint
ALTER TABLE "agent_sessions" DROP CONSTRAINT "agent_sessions_parent_check";--> statement-breakpoint
ALTER TABLE "agent_sessions" DROP CONSTRAINT "agent_sessions_parent_fk";
--> statement-breakpoint
ALTER TABLE "agent_sessions" DROP COLUMN "parent_session_id";
