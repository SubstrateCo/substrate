ALTER TABLE "agent_turn_source_messages" DROP CONSTRAINT "agent_turn_source_messages_unique";--> statement-breakpoint
ALTER TABLE "crm_deal_contacts" DROP CONSTRAINT "crm_deal_contacts_organization_id_deal_entity_id_contact_entity_id_unique";--> statement-breakpoint
ALTER TABLE "calendar_event_attendees" DROP CONSTRAINT "calendar_event_attendees_email_unique";--> statement-breakpoint
ALTER TABLE "table_row_actors" DROP CONSTRAINT "table_row_actors_cell_actor_unique";--> statement-breakpoint
ALTER TABLE "table_row_references" DROP CONSTRAINT "table_row_references_cell_entity_unique";--> statement-breakpoint
ALTER TABLE "interface_versions" DROP CONSTRAINT "interface_versions_interface_version_unique";--> statement-breakpoint
ALTER TABLE "messaging_messages" DROP CONSTRAINT "messaging_body_check";--> statement-breakpoint
ALTER TABLE "messaging_reactions" DROP CONSTRAINT "messaging_emoji_check";--> statement-breakpoint
ALTER TABLE "agent_subscriptions" DROP CONSTRAINT "agent_subscriptions_text_check";--> statement-breakpoint
ALTER TABLE "crm_settings" DROP CONSTRAINT "crm_settings_currency";--> statement-breakpoint
ALTER TABLE "organization_connections" DROP CONSTRAINT "organization_connections_approved_by_user_id_fk";
--> statement-breakpoint
ALTER TABLE "messaging_messages" DROP CONSTRAINT "messaging_messages_conversation_id_author_actor_entity_id_messaging_participants_conversation_id_actor_entity_id_fk";
--> statement-breakpoint
ALTER TABLE "messaging_reactions" DROP CONSTRAINT "messaging_reactions_conversation_id_actor_entity_id_messaging_participants_conversation_id_actor_entity_id_fk";
--> statement-breakpoint
ALTER TABLE "messaging_connections" DROP CONSTRAINT "messaging_connections_approved_by_user_id_fk";
--> statement-breakpoint
ALTER TABLE "agent_requests" DROP CONSTRAINT "agent_requests_resolved_by_user_id_user_id_fk";
--> statement-breakpoint
ALTER TABLE "agent_requests" DROP CONSTRAINT "agent_requests_organization_id_agent_actor_entity_id_actors_organization_id_entity_id_fk";
--> statement-breakpoint
DROP INDEX "agent_turns_live_lease_idx";--> statement-breakpoint
DROP INDEX "file_upload_expiry_idx";--> statement-breakpoint
DROP INDEX "notification_message_idx";--> statement-breakpoint
DROP INDEX "calendar_events_completion_idx";--> statement-breakpoint
-- Each join table drops its id column and old primary key before its composite primary key is added.
ALTER TABLE "agent_turn_source_messages" DROP COLUMN "id";--> statement-breakpoint
ALTER TABLE "crm_deal_contacts" DROP COLUMN "id";--> statement-breakpoint
ALTER TABLE "calendar_event_attendees" DROP COLUMN "id";--> statement-breakpoint
ALTER TABLE "table_row_actors" DROP COLUMN "id";--> statement-breakpoint
ALTER TABLE "table_row_references" DROP COLUMN "id";--> statement-breakpoint
ALTER TABLE "interface_versions" DROP COLUMN "id";--> statement-breakpoint
ALTER TABLE "agent_turn_source_messages" ADD CONSTRAINT "agent_turn_source_messages_turn_id_message_id_pk" PRIMARY KEY("turn_id","message_id");--> statement-breakpoint
ALTER TABLE "crm_deal_contacts" ADD CONSTRAINT "crm_deal_contacts_organization_id_deal_entity_id_contact_entity_id_pk" PRIMARY KEY("organization_id","deal_entity_id","contact_entity_id");--> statement-breakpoint
ALTER TABLE "calendar_event_attendees" ADD CONSTRAINT "calendar_event_attendees_organization_id_event_entity_id_normalized_email_pk" PRIMARY KEY("organization_id","event_entity_id","normalized_email");--> statement-breakpoint
ALTER TABLE "table_row_actors" ADD CONSTRAINT "table_row_actors_organization_id_row_entity_id_column_id_actor_entity_id_pk" PRIMARY KEY("organization_id","row_entity_id","column_id","actor_entity_id");--> statement-breakpoint
ALTER TABLE "table_row_references" ADD CONSTRAINT "table_row_references_organization_id_row_entity_id_column_id_referenced_entity_id_pk" PRIMARY KEY("organization_id","row_entity_id","column_id","referenced_entity_id");--> statement-breakpoint
ALTER TABLE "interface_versions" ADD CONSTRAINT "interface_versions_organization_id_interface_entity_id_version_pk" PRIMARY KEY("organization_id","interface_entity_id","version");--> statement-breakpoint
CREATE INDEX "idempotent_request_created_brin" ON "idempotent_requests" USING brin ("created_at");--> statement-breakpoint
CREATE INDEX "meeting_call_thread_idx" ON "meeting_calls" USING btree ("thread_id");--> statement-breakpoint
CREATE INDEX "agent_work_items_agent_source_idx" ON "agent_work_items" USING btree ("user_agent_id","source","created_at") WHERE "agent_work_items"."source" IN ('self_wake', 'reflect', 'subscription_review');--> statement-breakpoint
CREATE INDEX "file_upload_expiry_idx" ON "file_uploads" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "notification_message_idx" ON "notifications" USING btree ("message_id") WHERE "notifications"."message_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "calendar_events_completion_idx" ON "calendar_events" USING btree ("organization_id","calendar_entity_id","ends_at") WHERE "calendar_events"."interactions_recorded_at" IS NULL AND "calendar_events"."kind" = 'default' AND "calendar_events"."status" <> 'cancelled';--> statement-breakpoint
ALTER TABLE "organization_connections" DROP COLUMN "approved_by";--> statement-breakpoint
ALTER TABLE "idempotent_requests" DROP COLUMN "turn_id";--> statement-breakpoint
ALTER TABLE "idempotent_requests" DROP COLUMN "attempt";--> statement-breakpoint
ALTER TABLE "file_uploads" DROP COLUMN "temporary_cleaned_at";--> statement-breakpoint
ALTER TABLE "messaging_connections" DROP COLUMN "approved_by";--> statement-breakpoint
ALTER TABLE "messaging_connections" DROP COLUMN "approved_at";--> statement-breakpoint
ALTER TABLE "agent_routines" DROP COLUMN "catch_up";--> statement-breakpoint
ALTER TABLE "agent_requests" DROP COLUMN "epoch";--> statement-breakpoint
ALTER TABLE "agent_requests" DROP COLUMN "resolved_by_user_id";--> statement-breakpoint
ALTER TABLE "crm_deals" DROP COLUMN "stage_entered_at";--> statement-breakpoint
ALTER TABLE "data_tables" DROP COLUMN "write_version";--> statement-breakpoint
-- validateBody enforces message content on every write path; the triggers checked it again at commit.
DROP TRIGGER "message_requires_content" ON "messaging_messages";--> statement-breakpoint
DROP TRIGGER "attachment_preserves_message_content" ON "message_attachments";--> statement-breakpoint
DROP FUNCTION "require_message_content"();
