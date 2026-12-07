CREATE TABLE "external_subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" text NOT NULL,
	"assistant_id" uuid NOT NULL,
	"scope" text NOT NULL,
	"scope_entity_id" uuid,
	"scope_conversation_id" uuid,
	"entity_types" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"groups" jsonb NOT NULL,
	"changed_fields" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"include_agents" boolean DEFAULT false NOT NULL,
	"status" text NOT NULL,
	"pause_reason" text,
	"instructions" text NOT NULL,
	"events_matched" integer DEFAULT 0 NOT NULL,
	"last_event_at" timestamp with time zone,
	"item_sequence" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "external_subscriptions_target_check" CHECK (("external_subscriptions"."scope" IN ('record', 'container')) = ("external_subscriptions"."scope_entity_id" IS NOT NULL)
        AND ("external_subscriptions"."scope" = 'conversation') = ("external_subscriptions"."scope_conversation_id" IS NOT NULL)
        AND ("external_subscriptions"."scope" = 'type') = (jsonb_array_length("external_subscriptions"."entity_types") > 0)),
	CONSTRAINT "external_subscriptions_groups_check" CHECK (jsonb_array_length("external_subscriptions"."groups") > 0),
	CONSTRAINT "external_subscriptions_pause_check" CHECK (("external_subscriptions"."status" = 'paused') = ("external_subscriptions"."pause_reason" IS NOT NULL)),
	CONSTRAINT "external_subscriptions_counts_check" CHECK ("external_subscriptions"."events_matched" >= 0 AND "external_subscriptions"."item_sequence" >= 0)
);
--> statement-breakpoint
ALTER TABLE "external_subscriptions" ADD CONSTRAINT "external_subscriptions_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_subscriptions" ADD CONSTRAINT "external_subscriptions_assistant_id_external_assistants_id_fk" FOREIGN KEY ("assistant_id") REFERENCES "public"."external_assistants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_subscriptions" ADD CONSTRAINT "external_subscriptions_actor_fk" FOREIGN KEY ("organization_id","assistant_id") REFERENCES "public"."actors"("organization_id","external_assistant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_subscriptions" ADD CONSTRAINT "external_subscriptions_scope_entity_fk" FOREIGN KEY ("organization_id","scope_entity_id") REFERENCES "public"."entities"("organization_id","entity_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_subscriptions" ADD CONSTRAINT "external_subscriptions_scope_conversation_fk" FOREIGN KEY ("organization_id","scope_conversation_id") REFERENCES "public"."messaging_conversations"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "external_subscriptions_target_unique" ON "external_subscriptions" USING btree ("assistant_id","scope","scope_entity_id") WHERE "external_subscriptions"."scope_entity_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "external_subscriptions_conversation_unique" ON "external_subscriptions" USING btree ("assistant_id","scope_conversation_id") WHERE "external_subscriptions"."scope_conversation_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "external_subscriptions_scope_conversation_idx" ON "external_subscriptions" USING btree ("scope_conversation_id") WHERE "external_subscriptions"."scope_conversation_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "external_subscriptions_scope_entity_idx" ON "external_subscriptions" USING btree ("organization_id","scope_entity_id") WHERE "external_subscriptions"."scope_entity_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "external_subscriptions_type_idx" ON "external_subscriptions" USING btree ("organization_id") WHERE "external_subscriptions"."scope" = 'type';--> statement-breakpoint
CREATE INDEX "external_subscriptions_assistant_idx" ON "external_subscriptions" USING btree ("assistant_id","created_at");