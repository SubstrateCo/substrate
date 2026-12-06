ALTER TABLE "agent_work_items" ADD COLUMN "agent_hops" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_subscriptions" ADD COLUMN "burst_full_at" timestamp with time zone;