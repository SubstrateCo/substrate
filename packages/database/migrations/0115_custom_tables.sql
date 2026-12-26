-- 0114_tables_entity_types must already be committed on an existing installation.
DO $$
BEGIN
  PERFORM 'table'::public.entity_type, 'table_row'::public.entity_type;
EXCEPTION WHEN SQLSTATE '55P04' THEN
  RAISE EXCEPTION 'Tables requires a committed 0114_tables_entity_types migration'
    USING ERRCODE = '55P04',
      HINT = 'Deploy and migrate through 0114 first; deploy 0115 and later migrations in a separate release.';
END
$$;--> statement-breakpoint
CREATE TABLE "data_tables" (
	"entity_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"entity_type" "entity_type" GENERATED ALWAYS AS ('table'::entity_type) STORED NOT NULL,
	"schema_version" integer DEFAULT 1 NOT NULL,
	"row_count" integer DEFAULT 0 NOT NULL,
	"views" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"primary_column_id" uuid,
	CONSTRAINT "data_tables_organization_entity_unique" UNIQUE("organization_id","entity_id"),
	CONSTRAINT "data_tables_row_count_check" CHECK ("data_tables"."row_count" >= 0)
);
--> statement-breakpoint
CREATE TABLE "table_columns" (
	"id" uuid NOT NULL,
	"organization_id" text NOT NULL,
	"table_entity_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"definition" jsonb NOT NULL,
	"reference_target_table_id" uuid,
	"reference_target_key" uuid GENERATED ALWAYS AS (coalesce(reference_target_table_id, '00000000-0000-0000-0000-000000000000'::uuid)) STORED NOT NULL,
	"reference_multiple" boolean GENERATED ALWAYS AS (coalesce((definition->>'multiple')::boolean, false)) STORED NOT NULL,
	CONSTRAINT "table_columns_organization_table_id_unique" UNIQUE("organization_id","table_entity_id","id"),
	CONSTRAINT "table_columns_reference_binding_unique" UNIQUE("organization_id","table_entity_id","id","reference_target_key","reference_multiple"),
	CONSTRAINT "table_columns_reference_target_check" CHECK ("table_columns"."reference_target_table_id" IS NULL OR
        ("table_columns"."reference_target_table_id" <> '00000000-0000-0000-0000-000000000000'::uuid
          AND "table_columns"."definition"->>'type' = 'record'
          AND "table_columns"."definition"->'types' = '["table_row"]'::jsonb))
);
--> statement-breakpoint
CREATE TABLE "table_row_actors" (
	"organization_id" text NOT NULL,
	"table_entity_id" uuid NOT NULL,
	"row_entity_id" uuid NOT NULL,
	"column_id" uuid NOT NULL,
	"actor_entity_id" uuid NOT NULL,
	CONSTRAINT "table_row_actors_organization_id_row_entity_id_column_id_actor_entity_id_pk" PRIMARY KEY("organization_id","row_entity_id","column_id","actor_entity_id")
);
--> statement-breakpoint
CREATE TABLE "table_row_references" (
	"organization_id" text NOT NULL,
	"table_entity_id" uuid NOT NULL,
	"row_entity_id" uuid NOT NULL,
	"column_id" uuid NOT NULL,
	"referenced_entity_id" uuid NOT NULL,
	"referenced_table_entity_id" uuid,
	"reference_target_key" uuid DEFAULT '00000000-0000-0000-0000-000000000000' NOT NULL,
	"reference_multiple" boolean DEFAULT false NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "table_row_references_organization_id_row_entity_id_column_id_referenced_entity_id_pk" PRIMARY KEY("organization_id","row_entity_id","column_id","referenced_entity_id"),
	CONSTRAINT "table_row_references_cell_position_unique" UNIQUE("organization_id","row_entity_id","column_id","position"),
	CONSTRAINT "table_row_references_target_check" CHECK (("table_row_references"."reference_target_key" = '00000000-0000-0000-0000-000000000000'::uuid
        AND "table_row_references"."referenced_table_entity_id" IS NULL)
        OR ("table_row_references"."referenced_table_entity_id" IS NOT NULL
          AND "table_row_references"."reference_target_key" = "table_row_references"."referenced_table_entity_id")),
	CONSTRAINT "table_row_references_cardinality_check" CHECK ("table_row_references"."reference_multiple" OR "table_row_references"."position" = 0),
	CONSTRAINT "table_row_references_position_check" CHECK ("table_row_references"."position" >= 0)
);
--> statement-breakpoint
CREATE TABLE "table_rows" (
	"entity_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"entity_type" "entity_type" GENERATED ALWAYS AS ('table_row'::entity_type) STORED NOT NULL,
	"table_entity_id" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "table_rows_organization_table_entity_unique" UNIQUE("organization_id","table_entity_id","entity_id")
);
--> statement-breakpoint
ALTER TABLE "object_variant_catalogs" DROP CONSTRAINT "object_variant_catalogs_scope_check";--> statement-breakpoint
ALTER TABLE "object_variant_catalogs" DROP CONSTRAINT "obj_variant_catalogs_scope_fk";--> statement-breakpoint
ALTER TABLE "object_variant_catalogs" drop column "scope_entity_type";--> statement-breakpoint
ALTER TABLE "object_variant_catalogs" ADD COLUMN "scope_entity_type" "entity_type" GENERATED ALWAYS AS (CASE
      WHEN object_key = 'task' THEN 'project'::entity_type
      WHEN object_key = 'table_row' THEN 'table'::entity_type ELSE NULL::entity_type END) STORED;--> statement-breakpoint
ALTER TABLE "object_variant_catalogs" ADD CONSTRAINT "object_variant_catalogs_scope_check" CHECK (scope_entity_type IS NOT NULL AND scope_id <> '00000000-0000-0000-0000-000000000000'::uuid);--> statement-breakpoint
ALTER TABLE "object_variant_catalogs" ADD CONSTRAINT "obj_variant_catalogs_scope_fk" FOREIGN KEY ("organization_id","scope_id","scope_entity_type") REFERENCES "public"."entities"("organization_id","entity_id","entity_type") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_tables" ADD CONSTRAINT "data_tables_organization_id_entity_id_entity_type_entities_organization_id_entity_id_entity_type_fk" FOREIGN KEY ("organization_id","entity_id","entity_type") REFERENCES "public"."entities"("organization_id","entity_id","entity_type") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_tables" ADD CONSTRAINT "data_tables_primary_column_fk" FOREIGN KEY ("organization_id","entity_id","primary_column_id") REFERENCES "public"."table_columns"("organization_id","table_entity_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "table_columns" ADD CONSTRAINT "table_columns_organization_id_table_entity_id_data_tables_organization_id_entity_id_fk" FOREIGN KEY ("organization_id","table_entity_id") REFERENCES "public"."data_tables"("organization_id","entity_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "table_row_actors" ADD CONSTRAINT "table_row_actors_organization_id_table_entity_id_row_entity_id_table_rows_organization_id_table_entity_id_entity_id_fk" FOREIGN KEY ("organization_id","table_entity_id","row_entity_id") REFERENCES "public"."table_rows"("organization_id","table_entity_id","entity_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "table_row_actors" ADD CONSTRAINT "table_row_actors_organization_id_table_entity_id_column_id_table_columns_organization_id_table_entity_id_id_fk" FOREIGN KEY ("organization_id","table_entity_id","column_id") REFERENCES "public"."table_columns"("organization_id","table_entity_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "table_row_actors" ADD CONSTRAINT "table_row_actors_organization_id_actor_entity_id_actors_organization_id_entity_id_fk" FOREIGN KEY ("organization_id","actor_entity_id") REFERENCES "public"."actors"("organization_id","entity_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "table_row_references" ADD CONSTRAINT "table_row_references_organization_id_table_entity_id_row_entity_id_table_rows_organization_id_table_entity_id_entity_id_fk" FOREIGN KEY ("organization_id","table_entity_id","row_entity_id") REFERENCES "public"."table_rows"("organization_id","table_entity_id","entity_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "table_row_references" ADD CONSTRAINT "table_row_references_organization_id_table_entity_id_column_id_table_columns_organization_id_table_entity_id_id_fk" FOREIGN KEY ("organization_id","table_entity_id","column_id") REFERENCES "public"."table_columns"("organization_id","table_entity_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "table_row_references" ADD CONSTRAINT "table_row_references_binding_fk" FOREIGN KEY ("organization_id","table_entity_id","column_id","reference_target_key","reference_multiple") REFERENCES "public"."table_columns"("organization_id","table_entity_id","id","reference_target_key","reference_multiple") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "table_row_references" ADD CONSTRAINT "table_row_references_target_row_fk" FOREIGN KEY ("organization_id","referenced_table_entity_id","referenced_entity_id") REFERENCES "public"."table_rows"("organization_id","table_entity_id","entity_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "table_row_references" ADD CONSTRAINT "table_row_references_organization_id_referenced_entity_id_entities_organization_id_entity_id_fk" FOREIGN KEY ("organization_id","referenced_entity_id") REFERENCES "public"."entities"("organization_id","entity_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "table_rows" ADD CONSTRAINT "table_rows_organization_id_entity_id_entity_type_entities_organization_id_entity_id_entity_type_fk" FOREIGN KEY ("organization_id","entity_id","entity_type") REFERENCES "public"."entities"("organization_id","entity_id","entity_type") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "table_rows" ADD CONSTRAINT "table_rows_organization_id_table_entity_id_data_tables_organization_id_entity_id_fk" FOREIGN KEY ("organization_id","table_entity_id") REFERENCES "public"."data_tables"("organization_id","entity_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "table_rows" ADD CONSTRAINT "table_rows_organization_id_entity_id_table_entity_id_entities_organization_id_entity_id_access_entity_id_fk" FOREIGN KEY ("organization_id","entity_id","table_entity_id") REFERENCES "public"."entities"("organization_id","entity_id","access_entity_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "table_row_references_referenced_idx" ON "table_row_references" USING btree ("organization_id","referenced_entity_id");
--> statement-breakpoint
ALTER TABLE "agent_object_bindings" ADD CONSTRAINT "agent_object_bindings_definition_organization_id_definition_entity_id_data_tables_organization_id_entity_id_fk" FOREIGN KEY ("definition_organization_id","definition_entity_id") REFERENCES "public"."data_tables"("organization_id","entity_id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
-- Use only the owner-designated runtime role. Never grant schema creation or
-- change workspace_schemas/entity_keys privileges to enable Tables.
DO $$
DECLARE
  recipient name;
  target regclass;
BEGIN
  IF current_user::regrole <> (
    SELECT relowner FROM pg_catalog.pg_class WHERE oid = 'public.workspace_schemas'::regclass
  ) OR current_user::regrole <> (
    SELECT proowner FROM pg_catalog.pg_proc WHERE oid = 'public.route_workspace_key()'::regprocedure
  ) THEN RAISE EXCEPTION 'Run Tables migrations as the workspace identity owner'; END IF;
  recipient := public.workspace_runtime_role();
  FOREACH target IN ARRAY ARRAY[
    'public.data_tables'::regclass, 'public.table_columns'::regclass,
    'public.table_rows'::regclass, 'public.table_row_actors'::regclass,
    'public.table_row_references'::regclass
   ] LOOP
    IF EXISTS (
      SELECT FROM pg_catalog.pg_class c WHERE c.oid = target
        AND (c.relowner <> current_user::regrole OR c.relrowsecurity
          OR c.relkind <> 'r' OR c.relpersistence <> 'p')
    ) OR EXISTS (
      SELECT FROM pg_catalog.pg_class c, LATERAL aclexplode(c.relacl) a
      WHERE c.oid = target AND a.grantee <> c.relowner
    ) OR EXISTS (
      SELECT FROM pg_catalog.pg_attribute c, LATERAL aclexplode(c.attacl) a
      WHERE c.attrelid = target AND a.grantee <> current_user::regrole
    ) THEN RAISE EXCEPTION 'Unsafe Tables privileges' USING ERRCODE = '42501'; END IF;
    IF recipient IS NOT NULL THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE %s TO %I', target, recipient);
    END IF;
  END LOOP;
END
$$;
--> statement-breakpoint
-- Catalog triggers own DDL. The runtime has only DML privileges.
CREATE FUNCTION public.workspace_table_storage(org text, tbl uuid) RETURNS text
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ns text := public.workspace_key_schema(org);
  target text := 'obj_' || replace(tbl::text, '-', '');
BEGIN
  IF NOT EXISTS (SELECT FROM pg_class WHERE relnamespace = ns::regnamespace
      AND relname = target AND relkind = 'r' AND relpersistence = 'p'
      AND relowner = current_user::regrole AND NOT relrowsecurity) THEN
    RAISE EXCEPTION 'Untrusted custom table storage';
  END IF;
  RETURN ns;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.provision_custom_table_storage() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ns text;
  target text;
  recipient name;
BEGIN
  IF TG_RELID <> 'public.data_tables'::regclass OR TG_OP <> 'INSERT'
    OR TG_WHEN <> 'AFTER' OR TG_LEVEL <> 'ROW' THEN
    RAISE EXCEPTION 'Invalid custom table source';
  END IF;
  recipient := public.workspace_runtime_role();
  ns := public.workspace_key_schema(NEW.organization_id);
  target := 'obj_' || replace(NEW.entity_id::text, '-', '');
  EXECUTE format('CREATE TABLE %I.%I (
    organization_id text NOT NULL CHECK (organization_id = %L),
    table_entity_id uuid NOT NULL CHECK (table_entity_id = %L::uuid),
    entity_id uuid PRIMARY KEY,
    CONSTRAINT workspace_custom_row FOREIGN KEY (organization_id, table_entity_id, entity_id)
      REFERENCES public.table_rows (organization_id, table_entity_id, entity_id) ON DELETE CASCADE
  )', ns, target, NEW.organization_id, NEW.entity_id);
  IF recipient IS NOT NULL THEN
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE %I.%I TO %I', ns, target, recipient);
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.drop_custom_table_storage() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE ns text;
BEGIN
  IF TG_RELID <> 'public.data_tables'::regclass OR TG_OP <> 'DELETE'
    OR TG_WHEN <> 'BEFORE' OR TG_LEVEL <> 'ROW' THEN
    RAISE EXCEPTION 'Invalid custom table source';
  END IF;
  PERFORM public.workspace_runtime_role();
  ns := public.workspace_table_storage(OLD.organization_id, OLD.entity_id);
  EXECUTE format('DROP TABLE %I.%I RESTRICT', ns, 'obj_' || replace(OLD.entity_id::text, '-', ''));
  RETURN OLD;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.guard_custom_table_catalog() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_RELID = 'public.data_tables'::regclass THEN
    IF (OLD.organization_id, OLD.entity_id) IS DISTINCT FROM (NEW.organization_id, NEW.entity_id) THEN
      RAISE EXCEPTION 'Custom table identity cannot change' USING ERRCODE = '23514';
    END IF;
  ELSIF TG_RELID = 'public.table_columns'::regclass THEN
    IF NEW.definition->>'id' IS DISTINCT FROM NEW.id::text
      OR NEW.definition->>'type' IS NULL
      OR NEW.definition->>'type' NOT IN
        ('text','url','number','checkbox','date','datetime','select','multi_select','actor','record','lookup') THEN
      RAISE EXCEPTION 'Invalid custom table field' USING ERRCODE = '23514';
    END IF;
    IF TG_OP = 'UPDATE' AND
      (OLD.organization_id, OLD.table_entity_id, OLD.id, OLD.definition->>'type') IS DISTINCT FROM
      (NEW.organization_id, NEW.table_entity_id, NEW.id, NEW.definition->>'type') THEN
      RAISE EXCEPTION 'Custom table field identity cannot change' USING ERRCODE = '23514';
    END IF;
  ELSE
    RAISE EXCEPTION 'Invalid custom table catalog source';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.add_custom_table_fields() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  batch record;
  ns text;
BEGIN
  IF TG_RELID <> 'public.table_columns'::regclass OR TG_OP <> 'INSERT'
    OR TG_WHEN <> 'AFTER' OR TG_LEVEL <> 'STATEMENT' THEN
    RAISE EXCEPTION 'Invalid custom field source';
  END IF;
  FOR batch IN
    SELECT organization_id, table_entity_id,
      string_agg(format('ADD COLUMN %I %s', 'f_' || replace(id::text, '-', ''), storage_type),
        ', ' ORDER BY id) FILTER (WHERE storage_type IS NOT NULL) AS additions
    FROM (
      SELECT organization_id, table_entity_id, id,
        CASE definition->>'type'
          WHEN 'text' THEN 'text' WHEN 'url' THEN 'text' WHEN 'number' THEN 'double precision'
          WHEN 'checkbox' THEN 'boolean' WHEN 'date' THEN 'date' WHEN 'datetime' THEN 'timestamptz'
          WHEN 'select' THEN 'text' WHEN 'multi_select' THEN 'text[]'
        END AS storage_type
      FROM added_custom_fields
    ) fields GROUP BY organization_id, table_entity_id ORDER BY organization_id, table_entity_id
  LOOP
    PERFORM public.workspace_runtime_role();
    IF (SELECT count(*) FROM public.table_columns WHERE organization_id = batch.organization_id
      AND table_entity_id = batch.table_entity_id) > 50 THEN
      RAISE EXCEPTION 'Too many custom table fields' USING ERRCODE = '23514';
    END IF;
    ns := public.workspace_table_storage(batch.organization_id, batch.table_entity_id);
    IF batch.additions IS NOT NULL THEN
      EXECUTE format('ALTER TABLE ONLY %I.%I %s', ns,
        'obj_' || replace(batch.table_entity_id::text, '-', ''), batch.additions);
    END IF;
  END LOOP;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.drop_custom_table_field() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE ns text;
BEGIN
  IF TG_RELID <> 'public.table_columns'::regclass OR TG_OP <> 'DELETE'
    OR TG_WHEN <> 'AFTER' OR TG_LEVEL <> 'ROW' THEN
    RAISE EXCEPTION 'Invalid custom field source';
  END IF;
  PERFORM public.workspace_runtime_role();
  -- A definition-owned cascade has already dropped the physical table.
  IF NOT EXISTS (SELECT FROM public.data_tables
    WHERE organization_id = OLD.organization_id AND entity_id = OLD.table_entity_id) THEN
    RETURN OLD;
  END IF;
  ns := public.workspace_table_storage(OLD.organization_id, OLD.table_entity_id);
  IF OLD.definition->>'type' NOT IN ('actor','record','lookup') THEN
    EXECUTE format('ALTER TABLE ONLY %I.%I DROP COLUMN %I RESTRICT', ns,
      'obj_' || replace(OLD.table_entity_id::text, '-', ''), 'f_' || replace(OLD.id::text, '-', ''));
  END IF;
  RETURN OLD;
END
$$;
--> statement-breakpoint
CREATE TRIGGER provision_custom_table_storage AFTER INSERT ON public.data_tables
  FOR EACH ROW EXECUTE FUNCTION public.provision_custom_table_storage();
--> statement-breakpoint
CREATE TRIGGER drop_custom_table_storage BEFORE DELETE ON public.data_tables
  FOR EACH ROW EXECUTE FUNCTION public.drop_custom_table_storage();
--> statement-breakpoint
CREATE TRIGGER guard_custom_table_identity BEFORE UPDATE ON public.data_tables
  FOR EACH ROW EXECUTE FUNCTION public.guard_custom_table_catalog();
--> statement-breakpoint
CREATE TRIGGER guard_custom_table_field BEFORE INSERT OR UPDATE ON public.table_columns
  FOR EACH ROW EXECUTE FUNCTION public.guard_custom_table_catalog();
--> statement-breakpoint
CREATE TRIGGER add_custom_table_fields AFTER INSERT ON public.table_columns
  REFERENCING NEW TABLE AS added_custom_fields FOR EACH STATEMENT EXECUTE FUNCTION public.add_custom_table_fields();
--> statement-breakpoint
CREATE TRIGGER drop_custom_table_field AFTER DELETE ON public.table_columns
  FOR EACH ROW EXECUTE FUNCTION public.drop_custom_table_field();
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.workspace_table_storage(text,uuid), public.provision_custom_table_storage(),
  public.drop_custom_table_storage(), public.guard_custom_table_catalog(), public.add_custom_table_fields(),
  public.drop_custom_table_field() FROM PUBLIC;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.grant_workspace_runtime(org text) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ns text := public.workspace_key_schema(org);
  recipient name := public.workspace_runtime_role();
  targets text;
  catalog record;
BEGIN
  IF current_user::regrole <> (SELECT proowner FROM pg_proc
      WHERE oid = 'public.route_workspace_key()'::regprocedure)
    OR NOT public.workspace_contacts_present(org, ns)
  THEN RAISE EXCEPTION 'Untrusted workspace'; END IF;
  IF recipient IS NULL THEN RETURN; END IF;
  IF has_schema_privilege(recipient, ns, 'CREATE') OR
     has_any_column_privilege(recipient, format('%I.entity_keys', ns), 'SELECT,INSERT,UPDATE,REFERENCES') OR
     has_table_privilege(recipient, format('%I.entity_keys', ns),
       'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
    RAISE EXCEPTION 'Unsafe workspace privileges' USING ERRCODE = '42501';
  END IF;
  SELECT string_agg(format('%I.%I', ns, c.relname), ', ') INTO targets
    FROM pg_class c WHERE c.relnamespace = ns::regnamespace
      AND c.relname = ANY(public.workspace_contact_tables() || ARRAY['tasks','projects'])
      AND c.relkind = 'r' AND c.relpersistence = 'p' AND c.relowner = current_user::regrole
      AND NOT has_table_privilege(recipient, c.oid, 'TRUNCATE,REFERENCES,TRIGGER')
    HAVING count(*) = cardinality(public.workspace_contact_tables()) + 2;
  IF targets IS NULL THEN RAISE EXCEPTION 'Unsafe workspace tables'; END IF;
  EXECUTE format('GRANT USAGE ON SCHEMA %I TO %I', ns, recipient);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE %s TO %I', targets, recipient);
  FOR catalog IN SELECT entity_id FROM public.data_tables WHERE organization_id = org LOOP
    PERFORM public.workspace_table_storage(org, catalog.entity_id);
    IF has_table_privilege(recipient,
      format('%I.%I', ns, 'obj_' || replace(catalog.entity_id::text, '-', '')),
      'TRUNCATE,REFERENCES,TRIGGER') THEN
      RAISE EXCEPTION 'Unsafe custom table privileges' USING ERRCODE = '42501';
    END IF;
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE %I.%I TO %I',
      ns, 'obj_' || replace(catalog.entity_id::text, '-', ''), recipient);
  END LOOP;
END
$$;
