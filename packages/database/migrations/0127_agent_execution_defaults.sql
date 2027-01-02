ALTER TABLE "user_agents" ALTER COLUMN "max_concurrent_turns" SET DEFAULT 8;--> statement-breakpoint
ALTER TABLE "user_agents" ALTER COLUMN "execution_limits" SET DEFAULT '{"starts":48,"tools":512,"minutes":480,"proposals":4,"reviewedProposals":8}'::jsonb;--> statement-breakpoint
UPDATE "user_agents"
SET "max_concurrent_turns" = 8,
    "execution_limits" = "execution_limits" || '{"starts":48,"tools":512,"minutes":480}'::jsonb;
