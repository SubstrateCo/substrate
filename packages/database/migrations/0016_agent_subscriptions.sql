CREATE TABLE "agent_subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" text NOT NULL,
	"user_agent_id" uuid NOT NULL,
	"agent_actor_entity_id" uuid NOT NULL,
	"owner_user_id" text NOT NULL,
	"scope" text NOT NULL,
	"scope_entity_id" uuid,
	"entity_types" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"groups" jsonb NOT NULL,
	"changed_fields" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"include_agents" boolean DEFAULT false NOT NULL,
	"level" text DEFAULT 'report' NOT NULL,
	"status" text NOT NULL,
	"pause_reason" text,
	"created_by" text NOT NULL,
	"instructions" text DEFAULT '' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"destination_conversation_id" uuid NOT NULL,
	"destination_thread_id" uuid,
	"events_matched" integer DEFAULT 0 NOT NULL,
	"events_skipped" integer DEFAULT 0 NOT NULL,
	"noise_since" timestamp with time zone DEFAULT now() NOT NULL,
	"last_event_at" timestamp with time zone,
	"last_fired_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_subscriptions_target_check" CHECK (("agent_subscriptions"."scope" IN ('record', 'container')) = ("agent_subscriptions"."scope_entity_id" IS NOT NULL)
        AND ("agent_subscriptions"."scope" = 'type') = (jsonb_array_length("agent_subscriptions"."entity_types") > 0)
        AND ("agent_subscriptions"."scope" = 'responsible') = ("agent_subscriptions"."created_by" = 'system')),
	CONSTRAINT "agent_subscriptions_groups_check" CHECK (jsonb_array_length("agent_subscriptions"."groups") > 0),
	CONSTRAINT "agent_subscriptions_pause_check" CHECK (("agent_subscriptions"."status" = 'paused') = ("agent_subscriptions"."pause_reason" IS NOT NULL)),
	CONSTRAINT "agent_subscriptions_text_check" CHECK (length("agent_subscriptions"."instructions") <= 2000 AND length("agent_subscriptions"."notes") <= 4000),
	CONSTRAINT "agent_subscriptions_counts_check" CHECK ("agent_subscriptions"."events_matched" >= 0 AND "agent_subscriptions"."events_skipped" >= 0)
);
--> statement-breakpoint
ALTER TABLE "agent_subscriptions" ADD CONSTRAINT "agent_subscriptions_owner_fk" FOREIGN KEY ("owner_user_id","user_agent_id") REFERENCES "public"."user_agents"("user_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_subscriptions" ADD CONSTRAINT "agent_subscriptions_agent_actor_fk" FOREIGN KEY ("organization_id","agent_actor_entity_id","user_agent_id") REFERENCES "public"."actors"("organization_id","entity_id","user_agent_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_subscriptions" ADD CONSTRAINT "agent_subscriptions_scope_entity_fk" FOREIGN KEY ("organization_id","scope_entity_id") REFERENCES "public"."entities"("organization_id","entity_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_subscriptions" ADD CONSTRAINT "agent_subscriptions_destination_conversation_fk" FOREIGN KEY ("destination_conversation_id") REFERENCES "public"."messaging_conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_subscriptions" ADD CONSTRAINT "agent_subscriptions_destination_thread_fk" FOREIGN KEY ("destination_conversation_id","destination_thread_id") REFERENCES "public"."messaging_messages"("conversation_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "agent_subscriptions_responsible_unique" ON "agent_subscriptions" USING btree ("agent_actor_entity_id") WHERE "agent_subscriptions"."scope" = 'responsible';--> statement-breakpoint
CREATE UNIQUE INDEX "agent_subscriptions_target_unique" ON "agent_subscriptions" USING btree ("user_agent_id","scope","scope_entity_id") WHERE "agent_subscriptions"."scope_entity_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "agent_subscriptions_scope_entity_idx" ON "agent_subscriptions" USING btree ("organization_id","scope_entity_id") WHERE "agent_subscriptions"."scope_entity_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "agent_subscriptions_type_idx" ON "agent_subscriptions" USING btree ("organization_id") WHERE "agent_subscriptions"."scope" = 'type';--> statement-breakpoint
CREATE INDEX "agent_subscriptions_agent_idx" ON "agent_subscriptions" USING btree ("user_agent_id","created_at");