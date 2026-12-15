ALTER TABLE "user_agents" DROP CONSTRAINT "user_agents_concurrency_check";--> statement-breakpoint
ALTER TABLE "user_agents" ALTER COLUMN "max_concurrent_turns" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "user_agents" ADD CONSTRAINT "user_agents_concurrency_check" CHECK ("user_agents"."max_concurrent_turns" >= 1);