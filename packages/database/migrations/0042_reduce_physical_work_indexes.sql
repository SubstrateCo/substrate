DROP INDEX "entities_organization_access_idx";--> statement-breakpoint
CREATE INDEX "entities_deleted_idx" ON "entities" USING btree ("organization_id","entity_id") WHERE "entities"."deleted_at" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "entities_library_idx" ON "entities" USING btree ("organization_id","entity_id") WHERE "entities"."entity_type" IN ('file', 'file_folder') AND "entities"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "entities_task_updated_idx" ON "entities" USING btree ("organization_id","updated_at","entity_id") WHERE "entities"."entity_type" = 'task';--> statement-breakpoint
CREATE INDEX "messaging_message_settled_by_idx" ON "messaging_messages" USING btree ("conversation_id","settled_by_actor_entity_id") WHERE "messaging_messages"."settled_by_actor_entity_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "meeting_call_conversation_idx" ON "meeting_calls" USING btree ("conversation_id","scope_thread_id");--> statement-breakpoint
CREATE INDEX "agent_requests_anchor_idx" ON "agent_requests" USING btree ("anchor_message_id") WHERE "agent_requests"."anchor_message_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "agent_requests_thread_idx" ON "agent_requests" USING btree ("thread_id") WHERE "agent_requests"."thread_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "entities_organization_access_idx" ON "entities" USING btree ("organization_id","access_entity_id","entity_type");--> statement-breakpoint
ALTER TABLE "agent_subscriptions" DROP COLUMN "noise_since";