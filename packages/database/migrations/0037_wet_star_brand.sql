CREATE TABLE "messaging_sidebar_sections" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" text NOT NULL,
	"actor_entity_id" uuid NOT NULL,
	"name" text NOT NULL,
	"position" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "messaging_sidebar_sections_owner_unique" UNIQUE("organization_id","actor_entity_id","id"),
	CONSTRAINT "messaging_sidebar_sections_name_check" CHECK (length(trim("messaging_sidebar_sections"."name")) BETWEEN 1 AND 80 AND "messaging_sidebar_sections"."name" = trim("messaging_sidebar_sections"."name")),
	CONSTRAINT "messaging_sidebar_sections_position_check" CHECK ("messaging_sidebar_sections"."position" >= 0)
);
--> statement-breakpoint
ALTER TABLE "messaging_participants" ADD COLUMN "sidebar_section_id" uuid;--> statement-breakpoint
ALTER TABLE "messaging_sidebar_sections" ADD CONSTRAINT "messaging_sidebar_sections_actor_fk" FOREIGN KEY ("organization_id","actor_entity_id") REFERENCES "public"."actors"("organization_id","entity_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "messaging_sidebar_sections_name_unique" ON "messaging_sidebar_sections" USING btree ("organization_id","actor_entity_id",lower("name"));--> statement-breakpoint
ALTER TABLE "messaging_participants" ADD CONSTRAINT "messaging_participants_sidebar_section_fk" FOREIGN KEY ("organization_id","actor_entity_id","sidebar_section_id") REFERENCES "public"."messaging_sidebar_sections"("organization_id","actor_entity_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "messaging_participants_sidebar_section_idx" ON "messaging_participants" USING btree ("sidebar_section_id") WHERE "messaging_participants"."sidebar_section_id" IS NOT NULL;