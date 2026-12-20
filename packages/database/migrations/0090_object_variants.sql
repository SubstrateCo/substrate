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
