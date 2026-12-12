ALTER TABLE "messaging_messages" ADD COLUMN "reply_to_message_id" uuid;--> statement-breakpoint
ALTER TABLE "agent_sessions" ADD COLUMN "goal_starts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_sessions" ADD COLUMN "goal_tool_calls" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_sessions" ADD COLUMN "goal_proposals" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_sessions" ADD COLUMN "goal_tokens" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_sessions" ADD COLUMN "goal_elapsed_ms" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_sessions" ADD COLUMN "report_sent" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_sessions" ADD COLUMN "source_revision" integer;--> statement-breakpoint
ALTER TABLE "agent_routines" ADD COLUMN "allow_report" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_subscriptions" ADD COLUMN "allow_report" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_subscriptions" ADD COLUMN "revision" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "messaging_messages" ADD CONSTRAINT "messaging_reply_target_fk" FOREIGN KEY ("conversation_id","reply_to_message_id") REFERENCES "public"."messaging_messages"("conversation_id","id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "messaging_messages" ADD CONSTRAINT "messaging_reply_requires_thread" CHECK ("messaging_messages"."reply_to_message_id" is null or "messaging_messages"."thread_id" is not null);