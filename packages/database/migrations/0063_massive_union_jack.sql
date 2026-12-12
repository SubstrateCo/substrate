ALTER TABLE "user_agents" ADD COLUMN "activity" text DEFAULT 'assigned' NOT NULL;--> statement-breakpoint
ALTER TABLE "user_agents" ADD COLUMN "autonomy" text DEFAULT 'prepare' NOT NULL;--> statement-breakpoint
ALTER TABLE "desktop_devices" ADD COLUMN "background_paused" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "messaging_messages" ADD COLUMN "attention_due_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "messaging_attention_due_idx" ON "messaging_messages" USING btree ("attention_due_at") WHERE "messaging_messages"."attention_due_at" IS NOT NULL;