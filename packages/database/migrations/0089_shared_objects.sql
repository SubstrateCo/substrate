CREATE TABLE "object_extension_fields" (
	"organization_id" text NOT NULL,
	"object_key" "entity_type" NOT NULL,
	"field_id" uuid NOT NULL,
	"owner" text NOT NULL,
	"definition" jsonb NOT NULL,
	"kind" text GENERATED ALWAYS AS (CASE
      WHEN definition->>'type' = 'record'
        AND definition->'reference'->'target'->>'type' = 'table'
      THEN 'record:' || (definition->'reference'->'target'->>'tableId')
      ELSE definition->>'type' END) STORED,
	CONSTRAINT "obj_ext_fields_pk" PRIMARY KEY("organization_id","object_key","field_id"),
	CONSTRAINT "object_extension_fields_kind_unique" UNIQUE("organization_id","object_key","field_id","kind"),
	CONSTRAINT "object_extension_fields_id_check" CHECK ("object_extension_fields"."definition"->>'id' = "object_extension_fields"."field_id"::text)
);
--> statement-breakpoint
CREATE TABLE "object_extension_references" (
	"organization_id" text NOT NULL,
	"object_key" "entity_type" NOT NULL,
	"entity_id" uuid NOT NULL,
	"field_id" uuid NOT NULL,
	"kind" text DEFAULT 'record' NOT NULL,
	"referenced_entity_id" uuid NOT NULL,
	"referenced_table_entity_id" uuid GENERATED ALWAYS AS (CASE
      WHEN kind = 'record' THEN NULL ELSE substring(kind from 8)::uuid END) STORED,
	"referenced_entity_type" "entity_type" GENERATED ALWAYS AS (CASE
      WHEN kind = 'record' THEN NULL::entity_type ELSE 'table_row'::entity_type END) STORED,
	"position" integer NOT NULL,
	CONSTRAINT "obj_ext_refs_pk" PRIMARY KEY("organization_id","object_key","entity_id","field_id","referenced_entity_id"),
	CONSTRAINT "object_extension_references_kind_check" CHECK ("object_extension_references"."kind" = 'record' OR
      "object_extension_references"."kind" ~ '^record:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
	CONSTRAINT "object_extension_references_position_check" CHECK ("object_extension_references"."position" >= 0)
);
--> statement-breakpoint
CREATE TABLE "object_extension_schemas" (
	"organization_id" text NOT NULL,
	"object_key" "entity_type" NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"write_revision" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "obj_ext_schemas_pk" PRIMARY KEY("organization_id","object_key"),
	CONSTRAINT "object_extension_schemas_revision_check" CHECK ("object_extension_schemas"."revision" > 0 AND "object_extension_schemas"."write_revision" >= 0)
);
--> statement-breakpoint
CREATE TABLE "object_extension_values" (
	"entity_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"object_key" "entity_type" NOT NULL,
	"values" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "object_extension_values_object_entity_unique" UNIQUE("organization_id","object_key","entity_id"),
	CONSTRAINT "object_extension_values_object_check" CHECK (jsonb_typeof("object_extension_values"."values") = 'object'),
	CONSTRAINT "object_extension_values_version_check" CHECK ("object_extension_values"."version" >= 0)
);
--> statement-breakpoint
ALTER TABLE "data_tables" DROP CONSTRAINT "data_tables_row_count_check";--> statement-breakpoint
ALTER TABLE "table_columns" ADD COLUMN "reference_target_table_id" uuid;--> statement-breakpoint
ALTER TABLE "table_columns" ADD COLUMN "reference_target_key" uuid GENERATED ALWAYS AS (coalesce(reference_target_table_id, '00000000-0000-0000-0000-000000000000'::uuid)) STORED NOT NULL;--> statement-breakpoint
ALTER TABLE "table_columns" ADD COLUMN "reference_multiple" boolean GENERATED ALWAYS AS (coalesce((definition->>'multiple')::boolean, false)) STORED NOT NULL;--> statement-breakpoint
ALTER TABLE "table_row_references" ADD COLUMN "referenced_table_entity_id" uuid;--> statement-breakpoint
ALTER TABLE "table_row_references" ADD COLUMN "reference_target_key" uuid DEFAULT '00000000-0000-0000-0000-000000000000' NOT NULL;--> statement-breakpoint
ALTER TABLE "table_row_references" ADD COLUMN "reference_multiple" boolean DEFAULT false NOT NULL;--> statement-breakpoint
UPDATE "table_row_references" AS r
SET "reference_multiple" = c."reference_multiple",
    "position" = CASE WHEN c."reference_multiple" THEN r."position" ELSE 0 END
FROM "table_columns" AS c
WHERE r."organization_id" = c."organization_id"
  AND r."table_entity_id" = c."table_entity_id"
  AND r."column_id" = c."id";--> statement-breakpoint
ALTER TABLE "object_extension_fields" ADD CONSTRAINT "obj_ext_fields_schema_fk" FOREIGN KEY ("organization_id","object_key") REFERENCES "public"."object_extension_schemas"("organization_id","object_key") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "object_extension_references" ADD CONSTRAINT "obj_ext_refs_source_fk" FOREIGN KEY ("organization_id","object_key","entity_id") REFERENCES "public"."object_extension_values"("organization_id","object_key","entity_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "object_extension_references" ADD CONSTRAINT "obj_ext_refs_field_fk" FOREIGN KEY ("organization_id","object_key","field_id","kind") REFERENCES "public"."object_extension_fields"("organization_id","object_key","field_id","kind") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "object_extension_references" ADD CONSTRAINT "obj_ext_refs_target_fk" FOREIGN KEY ("organization_id","referenced_entity_id") REFERENCES "public"."entities"("organization_id","entity_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "object_extension_references" ADD CONSTRAINT "obj_ext_refs_target_container_fk" FOREIGN KEY ("organization_id","referenced_entity_id","referenced_table_entity_id") REFERENCES "public"."entities"("organization_id","entity_id","access_entity_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "object_extension_references" ADD CONSTRAINT "obj_ext_refs_target_type_fk" FOREIGN KEY ("organization_id","referenced_entity_id","referenced_entity_type") REFERENCES "public"."entities"("organization_id","entity_id","entity_type") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "object_extension_schemas" ADD CONSTRAINT "obj_ext_schemas_org_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "object_extension_values" ADD CONSTRAINT "obj_ext_values_entity_fk" FOREIGN KEY ("organization_id","entity_id","object_key") REFERENCES "public"."entities"("organization_id","entity_id","entity_type") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "object_extension_values" ADD CONSTRAINT "obj_ext_values_schema_fk" FOREIGN KEY ("organization_id","object_key") REFERENCES "public"."object_extension_schemas"("organization_id","object_key") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "object_extension_references_field_idx" ON "object_extension_references" USING btree ("organization_id","object_key","field_id","kind");--> statement-breakpoint
CREATE INDEX "object_extension_references_target_idx" ON "object_extension_references" USING btree ("organization_id","referenced_entity_id");--> statement-breakpoint
CREATE INDEX "object_extension_values_entity_idx" ON "object_extension_values" USING btree ("organization_id","entity_id");--> statement-breakpoint
ALTER TABLE "table_columns" ADD CONSTRAINT "table_columns_reference_binding_unique" UNIQUE("organization_id","table_entity_id","id","reference_target_key","reference_multiple");--> statement-breakpoint
ALTER TABLE "table_row_references" ADD CONSTRAINT "table_row_references_binding_fk" FOREIGN KEY ("organization_id","table_entity_id","column_id","reference_target_key","reference_multiple") REFERENCES "public"."table_columns"("organization_id","table_entity_id","id","reference_target_key","reference_multiple") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "table_row_references" ADD CONSTRAINT "table_row_references_target_row_fk" FOREIGN KEY ("organization_id","referenced_table_entity_id","referenced_entity_id") REFERENCES "public"."table_rows"("organization_id","table_entity_id","entity_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "table_row_references" ADD CONSTRAINT "table_row_references_cell_position_unique" UNIQUE("organization_id","row_entity_id","column_id","position");--> statement-breakpoint
ALTER TABLE "data_tables" ADD CONSTRAINT "data_tables_row_count_check" CHECK ("data_tables"."row_count" >= 0);--> statement-breakpoint
ALTER TABLE "table_columns" ADD CONSTRAINT "table_columns_reference_target_check" CHECK ("table_columns"."reference_target_table_id" IS NULL OR
        ("table_columns"."reference_target_table_id" <> '00000000-0000-0000-0000-000000000000'::uuid
          AND "table_columns"."definition"->>'type' = 'record'
          AND "table_columns"."definition"->'types' = '["table_row"]'::jsonb));--> statement-breakpoint
ALTER TABLE "table_row_references" ADD CONSTRAINT "table_row_references_target_check" CHECK (("table_row_references"."reference_target_key" = '00000000-0000-0000-0000-000000000000'::uuid
        AND "table_row_references"."referenced_table_entity_id" IS NULL)
        OR ("table_row_references"."referenced_table_entity_id" IS NOT NULL
          AND "table_row_references"."reference_target_key" = "table_row_references"."referenced_table_entity_id"));--> statement-breakpoint
ALTER TABLE "table_row_references" ADD CONSTRAINT "table_row_references_cardinality_check" CHECK ("table_row_references"."reference_multiple" OR "table_row_references"."position" = 0);
--> statement-breakpoint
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
CREATE TABLE "object_variant_catalogs" (
	"organization_id" text NOT NULL,
	"object_key" "entity_type" NOT NULL,
	"scope_id" uuid NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"write_revision" integer DEFAULT 0 NOT NULL,
	"catalog" jsonb NOT NULL,
	"scope_entity_id" uuid GENERATED ALWAYS AS (CASE
      WHEN object_key = 'deal' THEN NULL::uuid ELSE scope_id END) STORED,
	"scope_entity_type" "entity_type" GENERATED ALWAYS AS (CASE
      WHEN object_key = 'task' THEN 'project'::entity_type
      WHEN object_key = 'table_row' THEN 'table'::entity_type ELSE NULL::entity_type END) STORED,
	CONSTRAINT "obj_variant_catalogs_pk" PRIMARY KEY("organization_id","object_key","scope_id"),
	CONSTRAINT "object_variant_catalogs_scope_check" CHECK (("object_variant_catalogs"."object_key" = 'deal' AND "object_variant_catalogs"."scope_id" = '00000000-0000-0000-0000-000000000000'::uuid)
        OR ("object_variant_catalogs"."scope_entity_type" IS NOT NULL AND "object_variant_catalogs"."scope_id" <> '00000000-0000-0000-0000-000000000000'::uuid)),
	CONSTRAINT "object_variant_catalogs_revision_check" CHECK ("object_variant_catalogs"."revision" > 0 AND "object_variant_catalogs"."write_revision" >= 0)
);
--> statement-breakpoint
CREATE TABLE "object_variant_records" (
	"organization_id" text NOT NULL,
	"object_key" "entity_type" NOT NULL,
	"scope_id" uuid NOT NULL,
	"entity_id" uuid PRIMARY KEY NOT NULL,
	"variant_id" uuid NOT NULL,
	"state_id" uuid,
	"revision" integer NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"access_entity_id" uuid GENERATED ALWAYS AS (CASE
      WHEN object_key = 'deal' THEN entity_id ELSE scope_id END) STORED,
	CONSTRAINT "object_variant_records_revision_check" CHECK ("object_variant_records"."revision" > 0 AND "object_variant_records"."version" >= 0)
);
--> statement-breakpoint
ALTER TABLE "object_variant_catalogs" ADD CONSTRAINT "obj_variant_catalogs_org_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "object_variant_catalogs" ADD CONSTRAINT "obj_variant_catalogs_scope_fk" FOREIGN KEY ("organization_id","scope_entity_id","scope_entity_type") REFERENCES "public"."entities"("organization_id","entity_id","entity_type") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "object_variant_records" ADD CONSTRAINT "obj_variant_records_catalog_fk" FOREIGN KEY ("organization_id","object_key","scope_id") REFERENCES "public"."object_variant_catalogs"("organization_id","object_key","scope_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "object_variant_records" ADD CONSTRAINT "obj_variant_records_entity_fk" FOREIGN KEY ("organization_id","entity_id","object_key") REFERENCES "public"."entities"("organization_id","entity_id","entity_type") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "object_variant_records" ADD CONSTRAINT "obj_variant_records_scope_fk" FOREIGN KEY ("organization_id","entity_id","access_entity_id") REFERENCES "public"."entities"("organization_id","entity_id","access_entity_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "object_variant_catalogs_scope_idx" ON "object_variant_catalogs" USING btree ("organization_id","scope_entity_id");--> statement-breakpoint
CREATE INDEX "object_variant_records_catalog_idx" ON "object_variant_records" USING btree ("organization_id","object_key","scope_id","variant_id","state_id");--> statement-breakpoint
CREATE INDEX "object_variant_records_entity_idx" ON "object_variant_records" USING btree ("organization_id","entity_id");
