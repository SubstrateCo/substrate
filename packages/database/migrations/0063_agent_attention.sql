ALTER TABLE "user_agent_triggers" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE "user_agent_triggers" CASCADE;--> statement-breakpoint
DROP INDEX "agent_work_items_pending_thread_unique";--> statement-breakpoint
ALTER TABLE "user_agents" ADD COLUMN "activity" text DEFAULT 'assigned' NOT NULL;--> statement-breakpoint
ALTER TABLE "user_agents" ADD COLUMN "autonomy" text DEFAULT 'prepare' NOT NULL;--> statement-breakpoint
ALTER TABLE "desktop_devices" ADD COLUMN "background_paused" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "desktop_devices" ADD COLUMN "automatic_full_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "messaging_messages" ADD COLUMN "attention_due_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "messaging_messages" ADD COLUMN "reply_to_message_id" uuid;--> statement-breakpoint
ALTER TABLE "messaging_messages" ADD COLUMN "needs_mention" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_turns" ADD COLUMN "report_sent" boolean;--> statement-breakpoint
ALTER TABLE "agent_sessions" ADD COLUMN "source_revision" integer;--> statement-breakpoint
ALTER TABLE "agent_turns" ADD COLUMN "goal_turn_id" uuid;--> statement-breakpoint
ALTER TABLE "agent_turns" ADD COLUMN "goal_starts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_turns" ADD COLUMN "goal_tool_calls" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_turns" ADD COLUMN "goal_proposals" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_turns" ADD COLUMN "goal_tokens" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_turns" ADD COLUMN "goal_elapsed_ms" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_work_items" ADD COLUMN "goal_turn_id" uuid;--> statement-breakpoint
UPDATE agent_work_items AS item
SET goal_turn_id = parent.id
FROM agent_turns AS parent
WHERE item.session_id = parent.session_id AND item.organization_id = parent.organization_id
  AND item.source IN ('self_wake', 'recovery')
  AND parent.id::text = coalesce(item.source_ref->>'setInTurnId', item.source_ref->>'turnId')
  AND item.status IN ('pending', 'submitted', 'confirmed_unconsumed', 'uncertain');--> statement-breakpoint
ALTER TABLE "agent_routines" ADD COLUMN "allow_report" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_subscriptions" ADD COLUMN "task_status" text;--> statement-breakpoint
ALTER TABLE "agent_subscriptions" ADD COLUMN "standing" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_subscriptions" ADD COLUMN "allow_report" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_subscriptions" ADD COLUMN "revision" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "messaging_messages" ADD CONSTRAINT "messaging_reply_target_fk" FOREIGN KEY ("conversation_id","reply_to_message_id") REFERENCES "public"."messaging_messages"("conversation_id","id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "agent_turns" ADD CONSTRAINT "agent_turns_goal_fk" FOREIGN KEY ("organization_id","goal_turn_id") REFERENCES "public"."agent_turns"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_work_items" ADD CONSTRAINT "agent_work_items_goal_fk" FOREIGN KEY ("organization_id","goal_turn_id") REFERENCES "public"."agent_turns"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "messaging_reply_target_idx" ON "messaging_messages" USING btree ("reply_to_message_id","conversation_id") WHERE "messaging_messages"."reply_to_message_id" is not null;--> statement-breakpoint
CREATE INDEX "messaging_attention_due_idx" ON "messaging_messages" USING btree ("attention_due_at") WHERE "messaging_messages"."attention_due_at" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "agent_turns_goal_idx" ON "agent_turns" USING btree ("organization_id","goal_turn_id") WHERE "agent_turns"."goal_turn_id" is not null;--> statement-breakpoint
CREATE INDEX "agent_work_items_goal_idx" ON "agent_work_items" USING btree ("organization_id","goal_turn_id") WHERE "agent_work_items"."goal_turn_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "agent_work_items_pending_thread_unique" ON "agent_work_items" USING btree ("session_id",("source_ref"->'thread'->>'id'),(coalesce("goal_turn_id", "session_id"))) WHERE "agent_work_items"."source" = 'subscription_event' AND "agent_work_items"."status" = 'pending' AND "agent_work_items"."turn_id" IS NULL AND "agent_work_items"."source_ref"->'thread' IS NOT NULL AND "agent_work_items"."source_ref"->'thread'->>'sealed' IS NULL;--> statement-breakpoint
ALTER TABLE "messaging_messages" ADD CONSTRAINT "messaging_reply_requires_thread" CHECK ("messaging_messages"."reply_to_message_id" is null or "messaging_messages"."thread_id" is not null);
