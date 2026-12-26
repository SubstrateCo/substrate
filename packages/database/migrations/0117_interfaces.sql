ALTER TYPE "public"."entity_type" ADD VALUE 'interface';--> statement-breakpoint
-- Defer enum-label evaluation until row insertion, after this migration commits.
-- The row argument prevents constant folding at DDL time. This function is immutable:
-- every non-null identity always maps to the same fixed record type.
CREATE FUNCTION public.interface_entity_type(uuid) RETURNS public.entity_type
LANGUAGE plpgsql IMMUTABLE STRICT PARALLEL SAFE
AS $$ BEGIN RETURN 'interface'::text::public.entity_type; END $$;--> statement-breakpoint
CREATE TABLE "interface_versions" (
	"organization_id" text NOT NULL,
	"interface_entity_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"definition" jsonb NOT NULL,
	"actor_entity_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "interface_versions_organization_id_interface_entity_id_version_pk" PRIMARY KEY("organization_id","interface_entity_id","version"),
	CONSTRAINT "interface_versions_version_check" CHECK ("interface_versions"."version" > 0)
);
--> statement-breakpoint
CREATE TABLE "interfaces" (
	"entity_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"entity_type" "entity_type" GENERATED ALWAYS AS (public.interface_entity_type(entity_id)) STORED NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"current_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "interfaces_organization_entity_unique" UNIQUE("organization_id","entity_id"),
	CONSTRAINT "interfaces_description_check" CHECK (length("interfaces"."description") <= 1000),
	CONSTRAINT "interfaces_version_check" CHECK ("interfaces"."current_version" > 0)
);
--> statement-breakpoint
ALTER TABLE "interface_versions" ADD CONSTRAINT "interface_versions_organization_id_interface_entity_id_interfaces_organization_id_entity_id_fk" FOREIGN KEY ("organization_id","interface_entity_id") REFERENCES "public"."interfaces"("organization_id","entity_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interface_versions" ADD CONSTRAINT "interface_versions_organization_id_actor_entity_id_actors_organization_id_entity_id_fk" FOREIGN KEY ("organization_id","actor_entity_id") REFERENCES "public"."actors"("organization_id","entity_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interfaces" ADD CONSTRAINT "interfaces_organization_id_entity_id_entity_type_entities_organization_id_entity_id_entity_type_fk" FOREIGN KEY ("organization_id","entity_id","entity_type") REFERENCES "public"."entities"("organization_id","entity_id","entity_type") ON DELETE cascade ON UPDATE no action;