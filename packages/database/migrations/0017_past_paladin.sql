ALTER TABLE "agent_sessions" DROP CONSTRAINT "agent_sessions_agent_key_unique";--> statement-breakpoint
ALTER TABLE "agent_subscriptions" DROP CONSTRAINT "agent_subscriptions_text_check";--> statement-breakpoint
ALTER TABLE "user_agents" ADD COLUMN "memory_model" text;--> statement-breakpoint
CREATE UNIQUE INDEX "agent_work_items_live_reflect_unique" ON "agent_work_items" USING btree ("organization_id","user_agent_id") WHERE "agent_work_items"."source" = 'reflect' AND "agent_work_items"."status" IN ('pending', 'submitted', 'confirmed_unconsumed', 'uncertain');--> statement-breakpoint
ALTER TABLE "agent_subscriptions" DROP COLUMN "notes";--> statement-breakpoint
ALTER TABLE "agent_sessions" ADD CONSTRAINT "agent_sessions_agent_key_unique" UNIQUE("organization_id","user_agent_id","key");--> statement-breakpoint
ALTER TABLE "agent_subscriptions" ADD CONSTRAINT "agent_subscriptions_text_check" CHECK (length("agent_subscriptions"."instructions") <= 2000);