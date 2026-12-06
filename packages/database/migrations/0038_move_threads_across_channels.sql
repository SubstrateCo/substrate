ALTER TABLE "message_attachments" DROP CONSTRAINT "message_attachment_author_fk";
--> statement-breakpoint
ALTER TABLE "messaging_messages" DROP CONSTRAINT "messaging_thread_root_fk";
--> statement-breakpoint
ALTER TABLE "messaging_reactions" DROP CONSTRAINT "messaging_reactions_conversation_id_message_id_messaging_messages_conversation_id_id_fk";
--> statement-breakpoint
ALTER TABLE "message_entity_references" DROP CONSTRAINT "message_entity_references_conversation_id_message_id_messaging_messages_conversation_id_id_fk";
--> statement-breakpoint
ALTER TABLE "entity_activity" DROP CONSTRAINT "entity_activity_message_fk";
--> statement-breakpoint
ALTER TABLE "agent_sessions" DROP CONSTRAINT "agent_sessions_origin_thread_fk";
--> statement-breakpoint
ALTER TABLE "agent_sessions" DROP CONSTRAINT "agent_sessions_destination_thread_fk";
--> statement-breakpoint
ALTER TABLE "agent_turn_source_messages" DROP CONSTRAINT "agent_turn_source_messages_message_fk";
--> statement-breakpoint
ALTER TABLE "agent_routines" DROP CONSTRAINT "agent_routines_destination_thread_fk";
--> statement-breakpoint
ALTER TABLE "agent_subscriptions" DROP CONSTRAINT "agent_subscriptions_destination_thread_fk";
--> statement-breakpoint
ALTER TABLE "agent_requests" DROP CONSTRAINT "agent_requests_conversation_id_anchor_message_id_messaging_messages_conversation_id_id_fk";
--> statement-breakpoint
ALTER TABLE "agent_requests" DROP CONSTRAINT "agent_requests_conversation_id_thread_id_messaging_messages_conversation_id_id_fk";
--> statement-breakpoint
ALTER TABLE "messaging_thread_read_positions" DROP CONSTRAINT "messaging_thread_read_positions_thread_fk";
--> statement-breakpoint
ALTER TABLE "messaging_thread_followers" DROP CONSTRAINT "messaging_thread_followers_thread_fk";
--> statement-breakpoint
ALTER TABLE "message_attachments" ADD CONSTRAINT "message_attachment_author_fk" FOREIGN KEY ("conversation_id","message_id","file_organization_id","added_by_actor_entity_id") REFERENCES "public"."messaging_messages"("conversation_id","id","author_organization_id","author_actor_entity_id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "messaging_messages" ADD CONSTRAINT "messaging_thread_root_fk" FOREIGN KEY ("conversation_id","thread_id","thread_root") REFERENCES "public"."messaging_messages"("conversation_id","id","is_root") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "messaging_reactions" ADD CONSTRAINT "messaging_reactions_conversation_id_message_id_messaging_messages_conversation_id_id_fk" FOREIGN KEY ("conversation_id","message_id") REFERENCES "public"."messaging_messages"("conversation_id","id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "message_entity_references" ADD CONSTRAINT "message_entity_references_conversation_id_message_id_messaging_messages_conversation_id_id_fk" FOREIGN KEY ("conversation_id","message_id") REFERENCES "public"."messaging_messages"("conversation_id","id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "entity_activity" ADD CONSTRAINT "entity_activity_message_fk" FOREIGN KEY ("conversation_id","message_id") REFERENCES "public"."messaging_messages"("conversation_id","id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "agent_sessions" ADD CONSTRAINT "agent_sessions_origin_thread_fk" FOREIGN KEY ("origin_conversation_id","origin_thread_id") REFERENCES "public"."messaging_messages"("conversation_id","id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "agent_sessions" ADD CONSTRAINT "agent_sessions_destination_thread_fk" FOREIGN KEY ("destination_conversation_id","destination_thread_id") REFERENCES "public"."messaging_messages"("conversation_id","id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "agent_turn_source_messages" ADD CONSTRAINT "agent_turn_source_messages_message_fk" FOREIGN KEY ("conversation_id","message_id") REFERENCES "public"."messaging_messages"("conversation_id","id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "agent_routines" ADD CONSTRAINT "agent_routines_destination_thread_fk" FOREIGN KEY ("destination_conversation_id","destination_thread_id") REFERENCES "public"."messaging_messages"("conversation_id","id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "agent_subscriptions" ADD CONSTRAINT "agent_subscriptions_destination_thread_fk" FOREIGN KEY ("destination_conversation_id","destination_thread_id") REFERENCES "public"."messaging_messages"("conversation_id","id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "agent_requests" ADD CONSTRAINT "agent_requests_conversation_id_anchor_message_id_messaging_messages_conversation_id_id_fk" FOREIGN KEY ("conversation_id","anchor_message_id") REFERENCES "public"."messaging_messages"("conversation_id","id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "agent_requests" ADD CONSTRAINT "agent_requests_conversation_id_thread_id_messaging_messages_conversation_id_id_fk" FOREIGN KEY ("conversation_id","thread_id") REFERENCES "public"."messaging_messages"("conversation_id","id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "messaging_thread_read_positions" ADD CONSTRAINT "messaging_thread_read_positions_thread_fk" FOREIGN KEY ("conversation_id","thread_id") REFERENCES "public"."messaging_messages"("conversation_id","id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "messaging_thread_followers" ADD CONSTRAINT "messaging_thread_followers_thread_fk" FOREIGN KEY ("conversation_id","thread_id") REFERENCES "public"."messaging_messages"("conversation_id","id") ON DELETE cascade ON UPDATE cascade;