-- PostgreSQL must commit the entity types before generated columns use them.
-- Keep enum additions outside Drizzle's transaction, then make the table DDL atomic.
COMMIT;--> statement-breakpoint
ALTER TYPE "public"."entity_type" ADD VALUE IF NOT EXISTS 'table';--> statement-breakpoint
ALTER TYPE "public"."entity_type" ADD VALUE IF NOT EXISTS 'table_row';--> statement-breakpoint
BEGIN;--> statement-breakpoint
CREATE TABLE "data_tables" (
	"entity_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"entity_type" "entity_type" GENERATED ALWAYS AS ('table'::entity_type) STORED NOT NULL,
	"name" text NOT NULL,
	"schema_version" integer DEFAULT 1 NOT NULL,
	"write_version" integer DEFAULT 0 NOT NULL,
	"row_count" integer DEFAULT 0 NOT NULL,
	"views" jsonb DEFAULT '[]'::jsonb NOT NULL,
	CONSTRAINT "data_tables_organization_entity_unique" UNIQUE("organization_id","entity_id"),
	CONSTRAINT "data_tables_name_check" CHECK (length(trim("data_tables"."name")) BETWEEN 1 AND 200),
	CONSTRAINT "data_tables_row_count_check" CHECK ("data_tables"."row_count" BETWEEN 0 AND 10000)
);
--> statement-breakpoint
CREATE TABLE "table_activity" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" text NOT NULL,
	"table_entity_id" uuid NOT NULL,
	"row_entity_id" uuid,
	"actor_entity_id" uuid NOT NULL,
	"action" text NOT NULL,
	"request_id" uuid NOT NULL,
	"changes" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "table_columns" (
	"id" uuid NOT NULL,
	"organization_id" text NOT NULL,
	"table_entity_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"definition" jsonb NOT NULL,
	CONSTRAINT "table_columns_organization_table_id_unique" UNIQUE("organization_id","table_entity_id","id")
);
--> statement-breakpoint
CREATE TABLE "table_row_actors" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" text NOT NULL,
	"table_entity_id" uuid NOT NULL,
	"row_entity_id" uuid NOT NULL,
	"column_id" uuid NOT NULL,
	"actor_entity_id" uuid NOT NULL,
	CONSTRAINT "table_row_actors_cell_actor_unique" UNIQUE("organization_id","row_entity_id","column_id","actor_entity_id")
);
--> statement-breakpoint
CREATE TABLE "table_rows" (
	"entity_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"entity_type" "entity_type" GENERATED ALWAYS AS ('table_row'::entity_type) STORED NOT NULL,
	"table_entity_id" uuid NOT NULL,
	"values" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "table_rows_organization_table_entity_unique" UNIQUE("organization_id","table_entity_id","entity_id"),
	CONSTRAINT "table_rows_values_object_check" CHECK (jsonb_typeof("table_rows"."values") = 'object')
);
--> statement-breakpoint
ALTER TABLE "data_tables" ADD CONSTRAINT "data_tables_organization_id_entity_id_entity_type_entities_organization_id_entity_id_entity_type_fk" FOREIGN KEY ("organization_id","entity_id","entity_type") REFERENCES "public"."entities"("organization_id","entity_id","entity_type") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "table_activity" ADD CONSTRAINT "table_activity_organization_id_table_entity_id_data_tables_organization_id_entity_id_fk" FOREIGN KEY ("organization_id","table_entity_id") REFERENCES "public"."data_tables"("organization_id","entity_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "table_activity" ADD CONSTRAINT "table_activity_organization_id_table_entity_id_row_entity_id_table_rows_organization_id_table_entity_id_entity_id_fk" FOREIGN KEY ("organization_id","table_entity_id","row_entity_id") REFERENCES "public"."table_rows"("organization_id","table_entity_id","entity_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "table_activity" ADD CONSTRAINT "table_activity_organization_id_actor_entity_id_actors_organization_id_entity_id_fk" FOREIGN KEY ("organization_id","actor_entity_id") REFERENCES "public"."actors"("organization_id","entity_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "table_columns" ADD CONSTRAINT "table_columns_organization_id_table_entity_id_data_tables_organization_id_entity_id_fk" FOREIGN KEY ("organization_id","table_entity_id") REFERENCES "public"."data_tables"("organization_id","entity_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "table_row_actors" ADD CONSTRAINT "table_row_actors_organization_id_table_entity_id_row_entity_id_table_rows_organization_id_table_entity_id_entity_id_fk" FOREIGN KEY ("organization_id","table_entity_id","row_entity_id") REFERENCES "public"."table_rows"("organization_id","table_entity_id","entity_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "table_row_actors" ADD CONSTRAINT "table_row_actors_organization_id_table_entity_id_column_id_table_columns_organization_id_table_entity_id_id_fk" FOREIGN KEY ("organization_id","table_entity_id","column_id") REFERENCES "public"."table_columns"("organization_id","table_entity_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "table_row_actors" ADD CONSTRAINT "table_row_actors_organization_id_actor_entity_id_actors_organization_id_entity_id_fk" FOREIGN KEY ("organization_id","actor_entity_id") REFERENCES "public"."actors"("organization_id","entity_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "table_rows" ADD CONSTRAINT "table_rows_organization_id_entity_id_entity_type_entities_organization_id_entity_id_entity_type_fk" FOREIGN KEY ("organization_id","entity_id","entity_type") REFERENCES "public"."entities"("organization_id","entity_id","entity_type") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "table_rows" ADD CONSTRAINT "table_rows_organization_id_table_entity_id_data_tables_organization_id_entity_id_fk" FOREIGN KEY ("organization_id","table_entity_id") REFERENCES "public"."data_tables"("organization_id","entity_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "table_rows" ADD CONSTRAINT "table_rows_organization_id_entity_id_table_entity_id_entities_organization_id_entity_id_access_entity_id_fk" FOREIGN KEY ("organization_id","entity_id","table_entity_id") REFERENCES "public"."entities"("organization_id","entity_id","access_entity_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "table_activity_page_idx" ON "table_activity" USING btree ("organization_id","table_entity_id","id");--> statement-breakpoint
CREATE INDEX "table_activity_request_idx" ON "table_activity" USING btree ("organization_id","table_entity_id","request_id");
