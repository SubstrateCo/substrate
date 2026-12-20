CREATE TABLE "agent_object_bindings" (
	"subscription_id" uuid NOT NULL,
	"organization_id" text NOT NULL,
	"revision" integer NOT NULL,
	"subscription_revision" integer NOT NULL,
	"activated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"definition_id" text NOT NULL,
	"definition_organization_id" text,
	"definition_entity_id" uuid,
	"fields" jsonb NOT NULL,
	"conditions" jsonb NOT NULL,
	"disabled_reason" text,
	CONSTRAINT "agent_object_bindings_organization_id_subscription_id_pk" PRIMARY KEY("organization_id","subscription_id"),
	CONSTRAINT "agent_object_bindings_revision_check" CHECK ("agent_object_bindings"."revision" > 0 AND "agent_object_bindings"."subscription_revision" > 0),
	CONSTRAINT "agent_object_bindings_fields_check" CHECK (jsonb_array_length("agent_object_bindings"."fields") > 0),
	CONSTRAINT "agent_object_bindings_definition_check" CHECK (("agent_object_bindings"."definition_organization_id" is null) = ("agent_object_bindings"."definition_entity_id" is null)
        and ("agent_object_bindings"."definition_entity_id" is null or (
          "agent_object_bindings"."definition_organization_id" = "agent_object_bindings"."organization_id"
          and "agent_object_bindings"."definition_id" = "agent_object_bindings"."definition_entity_id"::text
        )))
);
--> statement-breakpoint
ALTER TABLE "agent_subscriptions" ADD CONSTRAINT "agent_subscriptions_organization_id_unique" UNIQUE("organization_id","id");--> statement-breakpoint
ALTER TABLE "agent_object_bindings" ADD CONSTRAINT "agent_object_bindings_organization_id_subscription_id_agent_subscriptions_organization_id_id_fk" FOREIGN KEY ("organization_id","subscription_id") REFERENCES "public"."agent_subscriptions"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_object_bindings" ADD CONSTRAINT "agent_object_bindings_definition_organization_id_definition_entity_id_data_tables_organization_id_entity_id_fk" FOREIGN KEY ("definition_organization_id","definition_entity_id") REFERENCES "public"."data_tables"("organization_id","entity_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_object_bindings_definition_idx" ON "agent_object_bindings" USING btree ("definition_organization_id","definition_entity_id");--> statement-breakpoint
