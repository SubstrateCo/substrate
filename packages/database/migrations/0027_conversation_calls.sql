ALTER TABLE "meeting_calls" DROP CONSTRAINT "meeting_calls_organization_id_conversation_id_meeting_channels_organization_id_conversation_id_fk";
--> statement-breakpoint
DROP TABLE "meeting_channels";--> statement-breakpoint
DROP INDEX "meeting_call_live_unique";--> statement-breakpoint
ALTER TABLE "meeting_calls" ADD COLUMN "message_id" uuid;--> statement-breakpoint
ALTER TABLE "meeting_calls" ADD COLUMN "thread_id" uuid;--> statement-breakpoint
ALTER TABLE "meeting_calls" ADD COLUMN "scope_thread_id" uuid;--> statement-breakpoint
ALTER TABLE "meeting_calls" ADD CONSTRAINT "meeting_calls_organization_id_conversation_id_messaging_conversations_organization_id_id_fk" FOREIGN KEY ("organization_id","conversation_id") REFERENCES "public"."messaging_conversations"("organization_id","id") ON DELETE SET NULL ("conversation_id") ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_calls" ADD CONSTRAINT "meeting_call_message_fk" FOREIGN KEY ("conversation_id","message_id") REFERENCES "public"."messaging_messages"("conversation_id","id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_calls" ADD CONSTRAINT "meeting_call_thread_fk" FOREIGN KEY ("conversation_id","thread_id") REFERENCES "public"."messaging_messages"("conversation_id","id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_calls" ADD CONSTRAINT "meeting_call_scope_thread_fk" FOREIGN KEY ("conversation_id","scope_thread_id") REFERENCES "public"."messaging_messages"("conversation_id","id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "meeting_call_thread_live_unique" ON "meeting_calls" USING btree ("conversation_id","scope_thread_id") WHERE "meeting_calls"."ended_at" IS NULL AND "meeting_calls"."scope_thread_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "meeting_call_live_unique" ON "meeting_calls" USING btree ("conversation_id") WHERE "meeting_calls"."ended_at" IS NULL AND "meeting_calls"."scope_thread_id" IS NULL;--> statement-breakpoint
ALTER TABLE "meeting_calls" ADD CONSTRAINT "meeting_call_message_unique" UNIQUE("message_id");
