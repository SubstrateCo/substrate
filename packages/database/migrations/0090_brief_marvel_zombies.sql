ALTER TABLE "object_extension_references" DROP CONSTRAINT "object_extension_references_kind_check";--> statement-breakpoint
ALTER TABLE "object_extension_references" DROP CONSTRAINT "obj_ext_refs_field_fk";--> statement-breakpoint
ALTER TABLE "object_extension_fields" ALTER COLUMN "kind" SET EXPRESSION AS (CASE
      WHEN definition->>'type' = 'record'
        AND definition->'reference'->'target'->>'type' = 'table'
      THEN 'record:' || (definition->'reference'->'target'->>'tableId')
      ELSE definition->>'type' END);--> statement-breakpoint
UPDATE "object_extension_references" AS r
SET "kind" = f."kind"
FROM "object_extension_fields" AS f
WHERE r."organization_id" = f."organization_id"
  AND r."object_key" = f."object_key"
  AND r."field_id" = f."field_id";--> statement-breakpoint
ALTER TABLE "object_extension_references" ADD CONSTRAINT "obj_ext_refs_field_fk" FOREIGN KEY ("organization_id","object_key","field_id","kind") REFERENCES "public"."object_extension_fields"("organization_id","object_key","field_id","kind") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "object_extension_references" ADD COLUMN "referenced_table_entity_id" uuid GENERATED ALWAYS AS (CASE
      WHEN kind = 'record' THEN NULL ELSE substring(kind from 8)::uuid END) STORED;--> statement-breakpoint
ALTER TABLE "object_extension_references" ADD COLUMN "referenced_entity_type" "entity_type" GENERATED ALWAYS AS (CASE
      WHEN kind = 'record' THEN NULL::entity_type ELSE 'table_row'::entity_type END) STORED;--> statement-breakpoint
ALTER TABLE "object_extension_references" ADD CONSTRAINT "obj_ext_refs_target_container_fk" FOREIGN KEY ("organization_id","referenced_entity_id","referenced_table_entity_id") REFERENCES "public"."entities"("organization_id","entity_id","access_entity_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "object_extension_references" ADD CONSTRAINT "obj_ext_refs_target_type_fk" FOREIGN KEY ("organization_id","referenced_entity_id","referenced_entity_type") REFERENCES "public"."entities"("organization_id","entity_id","entity_type") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "object_extension_references" ADD CONSTRAINT "object_extension_references_kind_check" CHECK ("object_extension_references"."kind" = 'record' OR
      "object_extension_references"."kind" ~ '^record:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$');
