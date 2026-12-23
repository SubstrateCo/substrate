CREATE TABLE "record_sidebar_items" (
	"organization_id" text NOT NULL,
	"actor_entity_id" uuid NOT NULL,
	"entity_type" "entity_type" NOT NULL,
	"record_entity_id" uuid NOT NULL,
	"section_id" uuid,
	"sidebar_sort_key" text,
	CONSTRAINT "record_sidebar_items_pk" PRIMARY KEY("organization_id","actor_entity_id","entity_type","record_entity_id")
);
--> statement-breakpoint
CREATE TABLE "record_sidebar_scopes" (
	"organization_id" text NOT NULL,
	"actor_entity_id" uuid NOT NULL,
	"entity_type" "entity_type" NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "record_sidebar_scopes_pk" PRIMARY KEY("organization_id","actor_entity_id","entity_type")
);
--> statement-breakpoint
CREATE TABLE "record_sidebar_sections" (
	"organization_id" text NOT NULL,
	"actor_entity_id" uuid NOT NULL,
	"entity_type" "entity_type" NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"name" text NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "record_sidebar_sections_owner_unique" UNIQUE("organization_id","actor_entity_id","entity_type","id"),
	CONSTRAINT "record_sidebar_sections_name_check" CHECK (length(trim("record_sidebar_sections"."name")) BETWEEN 1 AND 80 AND "record_sidebar_sections"."name" = trim("record_sidebar_sections"."name")),
	CONSTRAINT "record_sidebar_sections_position_check" CHECK ("record_sidebar_sections"."position" >= 0)
);
--> statement-breakpoint
ALTER TABLE "record_sidebar_items" ADD CONSTRAINT "record_sidebar_items_scope_fk" FOREIGN KEY ("organization_id","actor_entity_id","entity_type") REFERENCES "public"."record_sidebar_scopes"("organization_id","actor_entity_id","entity_type") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "record_sidebar_items" ADD CONSTRAINT "record_sidebar_items_record_fk" FOREIGN KEY ("organization_id","record_entity_id","entity_type") REFERENCES "public"."entities"("organization_id","entity_id","entity_type") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "record_sidebar_items" ADD CONSTRAINT "record_sidebar_items_section_fk" FOREIGN KEY ("organization_id","actor_entity_id","entity_type","section_id") REFERENCES "public"."record_sidebar_sections"("organization_id","actor_entity_id","entity_type","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "record_sidebar_scopes" ADD CONSTRAINT "record_sidebar_scopes_actor_fk" FOREIGN KEY ("organization_id","actor_entity_id") REFERENCES "public"."actors"("organization_id","entity_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "record_sidebar_sections" ADD CONSTRAINT "record_sidebar_sections_scope_fk" FOREIGN KEY ("organization_id","actor_entity_id","entity_type") REFERENCES "public"."record_sidebar_scopes"("organization_id","actor_entity_id","entity_type") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "record_sidebar_items_record_idx" ON "record_sidebar_items" USING btree ("organization_id","record_entity_id","entity_type");--> statement-breakpoint
CREATE UNIQUE INDEX "record_sidebar_sections_name_unique" ON "record_sidebar_sections" USING btree ("organization_id","actor_entity_id","entity_type",lower("name"));