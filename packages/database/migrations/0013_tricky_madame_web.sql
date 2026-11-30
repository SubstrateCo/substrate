ALTER TABLE "agent_routines" ADD COLUMN "expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "agent_routines" ADD COLUMN "max_runs" integer;--> statement-breakpoint
ALTER TABLE "agent_routines" ADD COLUMN "runs_started" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_routines" ADD CONSTRAINT "agent_routines_limits_check" CHECK ("agent_routines"."runs_started" >= 0 AND ("agent_routines"."max_runs" IS NULL OR "agent_routines"."max_runs" > 0));