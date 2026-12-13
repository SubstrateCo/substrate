DROP INDEX "agent_work_items_pending_thread_unique";--> statement-breakpoint
ALTER TABLE "agent_turns" ADD COLUMN "collaboration_root_turn_id" uuid;--> statement-breakpoint
ALTER TABLE "agent_turns" ADD COLUMN "collaboration_state" text;--> statement-breakpoint
ALTER TABLE "agent_turns" ADD COLUMN "collaboration_steps" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_turns" ADD COLUMN "collaboration_limit" integer DEFAULT 10 NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_turns" ADD COLUMN "collaboration_deliveries" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_turns" ADD COLUMN "collaboration_revision" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_work_items" ADD COLUMN "collaboration_root_turn_id" uuid;--> statement-breakpoint
ALTER TABLE "agent_turns" ADD CONSTRAINT "agent_turns_collaboration_fk" FOREIGN KEY ("organization_id","collaboration_root_turn_id") REFERENCES "public"."agent_turns"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_work_items" ADD CONSTRAINT "agent_work_items_collaboration_fk" FOREIGN KEY ("organization_id","collaboration_root_turn_id") REFERENCES "public"."agent_turns"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_turns_collaboration_idx" ON "agent_turns" USING btree ("collaboration_root_turn_id") WHERE "agent_turns"."collaboration_root_turn_id" is not null;--> statement-breakpoint
CREATE INDEX "agent_work_items_collaboration_idx" ON "agent_work_items" USING btree ("collaboration_root_turn_id") WHERE "agent_work_items"."collaboration_root_turn_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "agent_work_items_pending_thread_unique" ON "agent_work_items" USING btree ("session_id",("source_ref"->'thread'->>'id'),coalesce("goal_turn_id", "session_id"),coalesce("collaboration_root_turn_id", "session_id")) WHERE "agent_work_items"."source" = 'subscription_event' AND "agent_work_items"."status" = 'pending' AND "agent_work_items"."turn_id" IS NULL AND "agent_work_items"."source_ref"->'thread' IS NOT NULL AND "agent_work_items"."source_ref"->'thread'->>'sealed' IS NULL;