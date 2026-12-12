DROP TABLE "user_agent_triggers" CASCADE;--> statement-breakpoint
ALTER TABLE "agent_subscriptions" ADD COLUMN "standing" boolean DEFAULT false NOT NULL;