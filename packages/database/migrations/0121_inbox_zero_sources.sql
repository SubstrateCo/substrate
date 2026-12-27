CREATE TABLE "inbox_zero_configs" (
	"organization_id" text NOT NULL,
	"actor_entity_id" uuid NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"default_view" boolean DEFAULT false NOT NULL,
	CONSTRAINT "inbox_zero_configs_organization_id_actor_entity_id_pk" PRIMARY KEY("organization_id","actor_entity_id"),
	CONSTRAINT "inbox_zero_configs_revision_check" CHECK ("inbox_zero_configs"."revision" >= 0)
);
--> statement-breakpoint
CREATE TABLE "inbox_zero_sources" (
	"organization_id" text NOT NULL,
	"actor_entity_id" uuid NOT NULL,
	"id" uuid NOT NULL,
	"name" text NOT NULL,
	"enabled" boolean NOT NULL,
	"kind" text NOT NULL,
	"position" integer NOT NULL,
	"project_entity_id" uuid,
	"conversation_id" uuid,
	CONSTRAINT "inbox_zero_sources_organization_id_actor_entity_id_id_pk" PRIMARY KEY("organization_id","actor_entity_id","id"),
	CONSTRAINT "inbox_zero_sources_reference_check" CHECK (("inbox_zero_sources"."kind" = 'tasks' AND "inbox_zero_sources"."conversation_id" IS NULL)
        OR ("inbox_zero_sources"."kind" = 'channel' AND "inbox_zero_sources"."project_entity_id" IS NULL AND "inbox_zero_sources"."conversation_id" IS NOT NULL)),
	CONSTRAINT "inbox_zero_sources_position_check" CHECK ("inbox_zero_sources"."position" >= 0)
);
--> statement-breakpoint
ALTER TABLE "inbox_zero_configs" ADD CONSTRAINT "inbox_zero_configs_organization_id_actor_entity_id_actors_organization_id_entity_id_fk" FOREIGN KEY ("organization_id","actor_entity_id") REFERENCES "public"."actors"("organization_id","entity_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbox_zero_sources" ADD CONSTRAINT "inbox_zero_sources_organization_id_actor_entity_id_inbox_zero_configs_organization_id_actor_entity_id_fk" FOREIGN KEY ("organization_id","actor_entity_id") REFERENCES "public"."inbox_zero_configs"("organization_id","actor_entity_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbox_zero_sources" ADD CONSTRAINT "inbox_zero_sources_organization_id_project_entity_id_entities_organization_id_entity_id_fk" FOREIGN KEY ("organization_id","project_entity_id") REFERENCES "public"."entities"("organization_id","entity_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbox_zero_sources" ADD CONSTRAINT "inbox_zero_sources_organization_id_conversation_id_messaging_conversations_organization_id_id_fk" FOREIGN KEY ("organization_id","conversation_id") REFERENCES "public"."messaging_conversations"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "inbox_zero_sources_project_idx" ON "inbox_zero_sources" USING btree ("organization_id","project_entity_id");--> statement-breakpoint
CREATE INDEX "inbox_zero_sources_conversation_idx" ON "inbox_zero_sources" USING btree ("organization_id","conversation_id");