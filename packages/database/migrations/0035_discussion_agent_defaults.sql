CREATE TABLE "discussion_agent_defaults" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" text NOT NULL,
	"container_entity_id" uuid NOT NULL,
	"agent_actor_entity_id" uuid NOT NULL,
	"agent_actor_type" "actor_type" DEFAULT 'agent' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "discussion_agent_defaults_unique" UNIQUE("organization_id","container_entity_id","agent_actor_entity_id"),
	CONSTRAINT "discussion_agent_defaults_agent_check" CHECK ("discussion_agent_defaults"."agent_actor_type" = 'agent')
);
--> statement-breakpoint
ALTER TABLE "discussion_agent_defaults" ADD CONSTRAINT "discussion_agent_defaults_container_fk" FOREIGN KEY ("organization_id","container_entity_id","container_entity_id") REFERENCES "public"."entities"("organization_id","entity_id","access_entity_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discussion_agent_defaults" ADD CONSTRAINT "discussion_agent_defaults_agent_fk" FOREIGN KEY ("organization_id","agent_actor_entity_id","agent_actor_type") REFERENCES "public"."actors"("organization_id","entity_id","type") ON DELETE cascade ON UPDATE no action;