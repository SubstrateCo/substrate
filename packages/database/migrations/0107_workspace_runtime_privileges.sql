-- CREATE OR REPLACE preserves the old owner. Never split lifecycle and identity ownership.
DO $$
BEGIN
  IF EXISTS (
    SELECT FROM pg_proc WHERE oid IN (
      'public.route_workspace_key()'::regprocedure, 'public.remove_workspace_keys()'::regprocedure,
      'public.provision_new_workspace()'::regprocedure, 'public.drop_workspace_contacts()'::regprocedure,
      'public.drop_workspace_schema()'::regprocedure
    ) AND proowner <> current_user::regrole
  ) THEN RAISE EXCEPTION 'Run workspace migrations as the identity owner'; END IF;
END
$$;
--> statement-breakpoint
-- The owner designates one application role with GRANT EXECUTE ON FUNCTION
-- public.workspace_runtime_role() TO <role>. The ACL tracks the role by OID.
-- No grant means owner-only operation. Never use a caller-supplied setting as a grantee.
CREATE FUNCTION public.workspace_runtime_role() RETURNS name
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  grantee_role name;
  owner_id oid;
  caller_id oid;
BEGIN
  SELECT proowner INTO STRICT owner_id FROM pg_proc
    WHERE oid = 'public.route_workspace_key()'::regprocedure;
  SELECT oid INTO STRICT caller_id FROM pg_roles
    WHERE rolname = CASE WHEN current_setting('role') = 'none' THEN session_user
                         ELSE current_setting('role')::name END;
  SELECT r.rolname INTO grantee_role
  FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) a
  JOIN pg_roles r ON r.oid = a.grantee
  WHERE p.oid = 'public.workspace_runtime_role()'::regprocedure AND a.grantee <> p.proowner
    AND a.grantor = owner_id AND NOT a.is_grantable
    AND NOT (r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication OR r.rolbypassrls
      OR pg_has_role(r.oid, owner_id, 'MEMBER')
      OR has_database_privilege(r.oid, current_database(), 'CREATE')
      OR has_schema_privilege(r.oid, 'public', 'CREATE')
      OR has_table_privilege(r.oid, 'public.workspace_schemas', 'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER')
      OR has_any_column_privilege(r.oid, 'public.workspace_schemas', 'INSERT,UPDATE')
      OR has_function_privilege(r.oid, 'public.grant_workspace_runtime(text)', 'EXECUTE'));
  IF (SELECT count(*) FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) a
      WHERE p.oid = 'public.workspace_runtime_role()'::regprocedure AND a.grantee <> p.proowner)
      <> (CASE WHEN grantee_role IS NULL THEN 0 ELSE 1 END)
    OR (caller_id <> owner_id AND (grantee_role IS NULL OR NOT pg_has_role(caller_id, grantee_role, 'USAGE')))
  THEN RAISE EXCEPTION 'Unsafe or missing workspace runtime role' USING ERRCODE = '42501'; END IF;
  RETURN grantee_role;
END
$$;
--> statement-breakpoint
-- Owner-only. Also run after upgrading each existing binding with provision_workspace_contacts.
CREATE FUNCTION public.grant_workspace_runtime(org text) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ns text := public.workspace_key_schema(org);
  recipient name := public.workspace_runtime_role();
  targets text;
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
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.provision_new_workspace() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_RELID <> 'public.organization'::regclass OR TG_OP <> 'INSERT'
    OR TG_WHEN <> 'AFTER' OR TG_LEVEL <> 'ROW' THEN RAISE EXCEPTION 'Invalid workspace source'; END IF;
  PERFORM public.provision_workspace_contacts(NEW.id, public.workspace_schema_name(NEW.id));
  PERFORM public.grant_workspace_runtime(NEW.id);
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.drop_workspace_contacts() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE targets text;
BEGIN
  IF TG_RELID <> 'public.workspace_schemas'::regclass OR TG_OP <> 'DELETE'
    OR TG_WHEN <> 'BEFORE' OR TG_LEVEL <> 'ROW' THEN RAISE EXCEPTION 'Invalid workspace source'; END IF;
  PERFORM public.workspace_runtime_role();
  IF public.workspace_contacts_present(OLD.organization_id, OLD.schema_name) THEN
    SELECT string_agg(format('%I.%I', OLD.schema_name, t), ', ') INTO targets
    FROM unnest(public.workspace_contact_tables()) AS t;
    EXECUTE 'DROP TABLE ' || targets || ' RESTRICT';
  END IF;
  RETURN OLD;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.drop_workspace_schema() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ns text := public.workspace_schema_name(OLD.organization_id);
  registered text[] := ARRAY['tasks','projects'];
  targets text;
BEGIN
  IF TG_RELID <> 'public.workspace_schemas'::regclass OR TG_OP <> 'DELETE'
    OR TG_WHEN <> 'AFTER' OR TG_LEVEL <> 'ROW' THEN RAISE EXCEPTION 'Invalid workspace source'; END IF;
  IF OLD.schema_name IS DISTINCT FROM ns OR NOT EXISTS (
    SELECT FROM pg_namespace WHERE nspname = ns AND nspowner = current_user::regrole
  ) THEN RAISE EXCEPTION 'Invalid workspace binding'; END IF;
  IF OLD.contacts_provisioned OR to_regclass(format('%I.entity_keys', ns)) IS NOT NULL THEN
    registered := array_append(registered, 'entity_keys');
  END IF;
  SELECT string_agg(format('%I.%I', ns, c.relname), ', ') INTO targets FROM pg_class c
    WHERE c.relnamespace = ns::regnamespace AND c.relname = ANY(registered)
      AND c.relkind = 'r' AND c.relpersistence = 'p' AND c.relowner = current_user::regrole
    HAVING count(*) = cardinality(registered);
  IF targets IS NULL THEN RAISE EXCEPTION 'Invalid workspace tables'; END IF;
  EXECUTE 'DROP TABLE ' || targets || ' RESTRICT';
  EXECUTE format('DROP SCHEMA %I RESTRICT', ns);
  RETURN OLD;
END
$$;
--> statement-breakpoint
-- A rename may not change the destination or reinterpret the physical data.
CREATE FUNCTION public.guard_workspace_field() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF (OLD.organization_id, OLD.object_key, OLD.field_id, OLD.owner, OLD.definition->>'type')
     IS DISTINCT FROM
     (NEW.organization_id, NEW.object_key, NEW.field_id, NEW.owner, NEW.definition->>'type')
  THEN RAISE EXCEPTION 'Workspace field identity cannot change' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER guard_workspace_field BEFORE UPDATE ON public.object_extension_fields
  FOR EACH ROW WHEN (OLD.object_key IN ('task','project','contact','company','contact_interaction')
    OR NEW.object_key IN ('task','project','contact','company','contact_interaction'))
  EXECUTE FUNCTION public.guard_workspace_field();
--> statement-breakpoint
-- Transition rows exclude the UPDATE arm of the catalog upsert, including renames.
CREATE FUNCTION public.add_workspace_fields() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  batch record;
  ns text;
  target text;
BEGIN
  IF TG_RELID <> 'public.object_extension_fields'::regclass OR TG_OP <> 'INSERT'
    OR TG_WHEN <> 'AFTER' OR TG_LEVEL <> 'STATEMENT' THEN RAISE EXCEPTION 'Invalid field source'; END IF;
  FOR batch IN
    SELECT organization_id, object_key, count(*) AS total,
      count(storage_type) FILTER (WHERE definition->>'id' = field_id::text) AS supported,
      string_agg(format('ADD COLUMN %I %s', 'f_' || replace(field_id::text, '-', ''), storage_type),
        ', ' ORDER BY field_id) AS additions
    FROM (
      SELECT organization_id, object_key, field_id, definition,
        CASE definition->>'type'
          WHEN 'text' THEN 'text' WHEN 'url' THEN 'text' WHEN 'number' THEN 'double precision'
          WHEN 'checkbox' THEN 'boolean' WHEN 'date' THEN 'date' WHEN 'datetime' THEN 'timestamptz'
          WHEN 'select' THEN 'text' WHEN 'multi_select' THEN 'text[]'
        END AS storage_type
      FROM added_fields WHERE object_key IN ('task','project','contact','company','contact_interaction')
        AND definition->>'type' IS DISTINCT FROM 'record'
    ) f GROUP BY organization_id, object_key ORDER BY organization_id, object_key
  LOOP
    PERFORM public.workspace_runtime_role();
    IF batch.total <> batch.supported OR (SELECT count(*) FROM public.object_extension_fields
      WHERE organization_id = batch.organization_id AND object_key = batch.object_key) > 50 THEN
      RAISE EXCEPTION 'Invalid workspace field batch' USING ERRCODE = '23514';
    END IF;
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
--> statement-breakpoint
CREATE TRIGGER add_workspace_fields AFTER INSERT ON public.object_extension_fields
  REFERENCING NEW TABLE AS added_fields FOR EACH STATEMENT EXECUTE FUNCTION public.add_workspace_fields();
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.workspace_runtime_role(), public.grant_workspace_runtime(text),
  public.provision_workspace_tables(text,text), public.provision_workspace_contacts(text,text),
  public.provision_new_workspace(), public.drop_workspace_contacts(), public.drop_workspace_schema(),
  public.add_workspace_fields(), public.guard_workspace_field(), public.guard_workspace_keys(),
  public.workspace_key_schema(text), public.workspace_contacts_present(text,text)
  FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON public.workspace_schemas FROM PUBLIC;
