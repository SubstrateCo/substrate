ALTER TABLE "agent_subscriptions" ADD COLUMN "automatic_slot" integer;--> statement-breakpoint
ALTER TABLE "agent_subscriptions" ADD COLUMN "expires_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "agent_subscriptions_automatic_slot_unique" ON "agent_subscriptions" USING btree ("user_agent_id","automatic_slot") WHERE "agent_subscriptions"."automatic_slot" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "agent_subscriptions_expiry_idx" ON "agent_subscriptions" USING btree ("expires_at") WHERE "agent_subscriptions"."expires_at" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_subscriptions" ADD CONSTRAINT "agent_subscriptions_automatic_check" CHECK (("agent_subscriptions"."automatic_slot" IS NULL AND "agent_subscriptions"."expires_at" IS NULL)
        OR ("agent_subscriptions"."automatic_slot" IS NOT NULL AND "agent_subscriptions"."automatic_slot" BETWEEN 1 AND 50
          AND "agent_subscriptions"."expires_at" IS NOT NULL AND "agent_subscriptions"."scope" = 'conversation'
          AND "agent_subscriptions"."scope_thread_id" IS NOT NULL AND "agent_subscriptions"."created_by" = 'owner'));