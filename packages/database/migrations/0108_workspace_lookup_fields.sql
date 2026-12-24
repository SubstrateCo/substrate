-- Replace the existing trigger bodies in place, preserving the 0107 owner and ACLs.
DO $$
BEGIN
  IF EXISTS (
    SELECT FROM pg_catalog.pg_proc WHERE oid IN (
      'public.route_workspace_key()'::regprocedure,
      'public.guard_workspace_field()'::regprocedure,
      'public.add_workspace_fields()'::regprocedure
    ) AND proowner <> current_user::regrole
  ) THEN RAISE EXCEPTION 'Run workspace migrations as the identity owner'; END IF;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.guard_workspace_field() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF (OLD.organization_id, OLD.object_key, OLD.field_id, OLD.owner, OLD.definition->>'type')
     IS DISTINCT FROM
     (NEW.organization_id, NEW.object_key, NEW.field_id, NEW.owner, NEW.definition->>'type')
    OR NEW.definition->>'id' IS DISTINCT FROM NEW.field_id::text
    OR (OLD.definition->>'type' = 'lookup' AND (
      OLD.definition - 'name' IS DISTINCT FROM NEW.definition - 'name'
      OR jsonb_typeof(NEW.definition->'name') IS DISTINCT FROM 'string'
      OR btrim(NEW.definition->>'name') = ''))
    OR (OLD.definition->>'type' = 'record' AND
      (OLD.definition->'types', OLD.definition->'multiple') IS DISTINCT FROM
      (NEW.definition->'types', NEW.definition->'multiple'))
  THEN RAISE EXCEPTION 'Workspace field identity cannot change' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
-- Include virtual fields in validation and the catalog limit. Only scalars emit DDL.
CREATE OR REPLACE FUNCTION public.add_workspace_fields() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  batch record;
  ns text;
  target text;
BEGIN
  IF TG_RELID <> 'public.object_extension_fields'::regclass OR TG_OP <> 'INSERT'
    OR TG_WHEN <> 'AFTER' OR TG_LEVEL <> 'STATEMENT' THEN RAISE EXCEPTION 'Invalid field source'; END IF;
  FOR batch IN
    SELECT organization_id, object_key,
      bool_and((definition->>'id' = field_id::text AND CASE definition->>'type'
        WHEN 'record' THEN true
        WHEN 'lookup' THEN
          jsonb_typeof(definition->'name') = 'string' AND btrim(definition->>'name') <> ''
          AND jsonb_typeof(definition->'referenceFieldId') = 'string'
          AND definition->>'referenceFieldId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          AND jsonb_typeof(definition->'targetFieldId') = 'string' AND btrim(definition->>'targetFieldId') <> ''
          AND definition - ARRAY['id','name','type','referenceFieldId','targetFieldId'] = '{}'::jsonb
        ELSE storage_type IS NOT NULL
      END) IS TRUE) AS supported,
      string_agg(format('ADD COLUMN %I %s', 'f_' || replace(field_id::text, '-', ''), storage_type),
        ', ' ORDER BY field_id) FILTER (WHERE storage_type IS NOT NULL) AS additions
    FROM (
      SELECT organization_id, object_key, field_id, definition,
        CASE definition->>'type'
          WHEN 'text' THEN 'text' WHEN 'url' THEN 'text' WHEN 'number' THEN 'double precision'
          WHEN 'checkbox' THEN 'boolean' WHEN 'date' THEN 'date' WHEN 'datetime' THEN 'timestamptz'
          WHEN 'select' THEN 'text' WHEN 'multi_select' THEN 'text[]'
        END AS storage_type
      FROM added_fields WHERE object_key IN ('task','project','contact','company','contact_interaction')
    ) f GROUP BY organization_id, object_key ORDER BY organization_id, object_key
  LOOP
    PERFORM public.workspace_runtime_role();
    IF NOT batch.supported OR (SELECT count(*) FROM public.object_extension_fields
      WHERE organization_id = batch.organization_id AND object_key = batch.object_key) > 50 THEN
      RAISE EXCEPTION 'Invalid workspace field batch' USING ERRCODE = '23514';
    END IF;
    IF batch.additions IS NULL THEN CONTINUE; END IF;
    ns := public.workspace_key_schema(batch.organization_id);
    target := CASE batch.object_key WHEN 'task' THEN 'tasks' WHEN 'project' THEN 'projects'
      WHEN 'contact' THEN 'contacts' WHEN 'company' THEN 'companies'
      WHEN 'contact_interaction' THEN 'contact_interactions' END;
    IF target = ANY(public.workspace_contact_tables())
      AND NOT public.workspace_contacts_present(batch.organization_id, ns)
    THEN RAISE EXCEPTION 'Missing workspace contacts'; END IF;
    IF NOT EXISTS (
      SELECT FROM pg_class WHERE relnamespace = ns::regnamespace AND relname = target
        AND relkind = 'r' AND relpersistence = 'p' AND relowner = current_user::regrole
    ) THEN RAISE EXCEPTION 'Untrusted workspace field destination'; END IF;
    EXECUTE format('ALTER TABLE ONLY %I.%I %s', ns, target, batch.additions);
  END LOOP;
  RETURN NULL;
END
$$;
