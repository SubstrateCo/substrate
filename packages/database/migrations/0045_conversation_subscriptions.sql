ALTER TABLE "agent_subscriptions" DROP CONSTRAINT "agent_subscriptions_target_check";--> statement-breakpoint
ALTER TABLE "agent_subscriptions" ADD COLUMN "scope_conversation_id" uuid;--> statement-breakpoint
ALTER TABLE "agent_subscriptions" ADD CONSTRAINT "agent_subscriptions_scope_conversation_fk" FOREIGN KEY ("organization_id","scope_conversation_id") REFERENCES "public"."messaging_conversations"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "agent_subscriptions_conversation_unique" ON "agent_subscriptions" USING btree ("user_agent_id","scope_conversation_id") WHERE "agent_subscriptions"."scope_conversation_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "agent_subscriptions_scope_conversation_idx" ON "agent_subscriptions" USING btree ("scope_conversation_id") WHERE "agent_subscriptions"."scope_conversation_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_subscriptions" ADD CONSTRAINT "agent_subscriptions_target_check" CHECK (("agent_subscriptions"."scope" IN ('record', 'container')) = ("agent_subscriptions"."scope_entity_id" IS NOT NULL)
        AND ("agent_subscriptions"."scope" = 'conversation') = ("agent_subscriptions"."scope_conversation_id" IS NOT NULL)
        AND ("agent_subscriptions"."scope" = 'type') = (jsonb_array_length("agent_subscriptions"."entity_types") > 0)
        AND ("agent_subscriptions"."scope" = 'responsible') = ("agent_subscriptions"."created_by" = 'system'));