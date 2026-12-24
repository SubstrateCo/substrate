-- Install only the routing code here. With writers stopped, the existing per-organization
-- maintenance transaction calls provision_workspace_tables to backfill and switch each binding.
CREATE FUNCTION public.workspace_key_schema(org text) RETURNS text
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ns text := public.workspace_schema_name(org);
BEGIN
  IF NOT EXISTS (
    SELECT FROM public.workspace_schemas w
    JOIN pg_namespace n ON n.nspname = w.schema_name
    JOIN pg_class k ON k.relnamespace = n.oid AND k.relname = 'entity_keys'
    WHERE w.organization_id = org AND w.schema_name = ns
      AND n.nspowner = current_user::regrole AND k.relowner = n.nspowner
      AND k.relkind = 'r' AND k.relpersistence = 'p'
  ) THEN
    RAISE EXCEPTION 'Workspace identity binding missing or untrusted';
  END IF;
  RETURN ns;
END
$$;
--> statement-breakpoint
-- Only the owner can write keys. Also catch direct writes made accidentally by maintenance.
CREATE FUNCTION public.guard_workspace_keys() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF pg_trigger_depth() = 1 OR TG_OP = 'TRUNCATE' OR NOT EXISTS (
    SELECT FROM pg_class WHERE oid = TG_RELID AND relowner = current_user::regrole
  ) THEN
    RAISE EXCEPTION 'Workspace identity is maintained by the shared tables' USING ERRCODE = '42501';
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.route_workspace_key() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ns text;
  affected bigint;
  container uuid;
BEGIN
  IF TG_RELID NOT IN ('public.entities'::regclass, 'public.actors'::regclass) THEN
    RAISE EXCEPTION 'Invalid workspace identity source';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.entity_type = 'actor' OR
      (OLD.organization_id, OLD.entity_id, OLD.entity_type) IS DISTINCT FROM
      (NEW.organization_id, NEW.entity_id, NEW.entity_type)) THEN
    RAISE EXCEPTION 'Workspace identities cannot be reassigned' USING ERRCODE = '23503';
  END IF;
  ns := public.workspace_key_schema(NEW.organization_id);
  IF TG_OP = 'INSERT' THEN
    IF TG_RELID = 'public.actors'::regclass THEN
      container := NEW.entity_id;
    ELSE
      container := NEW.access_entity_id;
    END IF;
    EXECUTE format('INSERT INTO %I.entity_keys
      (organization_id, entity_id, entity_type, access_entity_id) VALUES ($1,$2,$3,$4)', ns)
      USING NEW.organization_id, NEW.entity_id, NEW.entity_type, container;
  ELSE
    -- The move's dependent CTE has already changed the local subtree by the time AFTER
    -- events run. Its FK checks follow the corresponding shared row events.
    EXECUTE format('UPDATE ONLY %I.entity_keys SET access_entity_id = $1
      WHERE organization_id = $2 AND entity_id = $3 AND entity_type = $4 AND access_entity_id = $5', ns)
      USING NEW.access_entity_id, NEW.organization_id, NEW.entity_id, NEW.entity_type, OLD.access_entity_id;
    GET DIAGNOSTICS affected = ROW_COUNT;
    IF affected <> 1 THEN RAISE EXCEPTION 'Missing workspace identity on move'; END IF;
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
-- A single delete per affected workspace lets native cascades remove a whole task tree,
-- regardless of the order in which the shared DELETE encountered parents and children.
CREATE FUNCTION public.remove_workspace_keys() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  batch record;
  affected bigint;
BEGIN
  IF TG_RELID NOT IN ('public.entities'::regclass, 'public.actors'::regclass) THEN
    RAISE EXCEPTION 'Invalid workspace identity source';
  END IF;
  FOR batch IN
    SELECT organization_id, array_agg(entity_id) AS ids FROM removed
    WHERE TG_RELID = 'public.actors'::regclass OR
      entity_type IN ('project','task','contact','company','contact_interaction')
    GROUP BY organization_id
  LOOP
    -- Organization deletion can already have dropped the entire binding.
    IF NOT EXISTS (SELECT FROM public.organization WHERE id = batch.organization_id) THEN
      CONTINUE;
    END IF;
    EXECUTE format('DELETE FROM ONLY %I.entity_keys WHERE organization_id = $1 AND entity_id = ANY($2)',
      public.workspace_key_schema(batch.organization_id)) USING batch.organization_id, batch.ids;
    GET DIAGNOSTICS affected = ROW_COUNT;
    IF affected <> cardinality(batch.ids) THEN RAISE EXCEPTION 'Missing workspace identity on delete'; END IF;
  END LOOP;
  RETURN NULL;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.route_workspace_key(), public.remove_workspace_keys() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER workspace_entity_insert AFTER INSERT ON public.entities FOR EACH ROW
  WHEN (NEW.entity_type IN ('project','task','contact','company','contact_interaction'))
  EXECUTE FUNCTION public.route_workspace_key();
--> statement-breakpoint
CREATE TRIGGER workspace_entity_update AFTER UPDATE OF organization_id, entity_id, entity_type, access_entity_id
  ON public.entities FOR EACH ROW
  WHEN ((OLD.entity_type IN ('project','task','contact','company','contact_interaction','actor')
      OR NEW.entity_type IN ('project','task','contact','company','contact_interaction','actor'))
    AND (OLD.organization_id, OLD.entity_id, OLD.entity_type, OLD.access_entity_id) IS DISTINCT FROM
        (NEW.organization_id, NEW.entity_id, NEW.entity_type, NEW.access_entity_id))
  EXECUTE FUNCTION public.route_workspace_key();
--> statement-breakpoint
CREATE TRIGGER workspace_entity_delete AFTER DELETE ON public.entities
  REFERENCING OLD TABLE AS removed FOR EACH STATEMENT EXECUTE FUNCTION public.remove_workspace_keys();
--> statement-breakpoint
-- A bare actor entity is not an actor. Only successful actors inserts create creator targets.
CREATE TRIGGER workspace_actor_insert AFTER INSERT ON public.actors
  FOR EACH ROW EXECUTE FUNCTION public.route_workspace_key();
--> statement-breakpoint
CREATE TRIGGER workspace_actor_update AFTER UPDATE OF organization_id, entity_id ON public.actors
  FOR EACH ROW WHEN ((OLD.organization_id, OLD.entity_id) IS DISTINCT FROM (NEW.organization_id, NEW.entity_id))
  EXECUTE FUNCTION public.route_workspace_key();
--> statement-breakpoint
CREATE TRIGGER workspace_actor_delete AFTER DELETE ON public.actors
  REFERENCING OLD TABLE AS removed FOR EACH STATEMENT EXECUTE FUNCTION public.remove_workspace_keys();
--> statement-breakpoint
CREATE FUNCTION public.prevent_bound_truncate() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT FROM public.workspace_schemas) THEN
    RAISE EXCEPTION 'Remove workspace bindings before truncating shared identity';
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER workspace_entity_truncate BEFORE TRUNCATE ON public.entities
  EXECUTE FUNCTION public.prevent_bound_truncate();
--> statement-breakpoint
CREATE TRIGGER workspace_actor_truncate BEFORE TRUNCATE ON public.actors
  EXECUTE FUNCTION public.prevent_bound_truncate();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.provision_workspace_tables(org text, ns text) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  existing boolean;
  fk record;
BEGIN
  IF org = '' OR ns IS DISTINCT FROM public.workspace_schema_name(org)
     OR current_user::regrole <> (SELECT proowner FROM pg_proc
       WHERE oid = 'public.route_workspace_key()'::regprocedure) THEN
    RAISE EXCEPTION 'Invalid workspace namespace or owner';
  END IF;
  INSERT INTO public.workspace_schemas (organization_id, schema_name) VALUES (org, ns)
    ON CONFLICT (organization_id) DO NOTHING;
  existing := NOT FOUND;
  IF existing THEN
    IF NOT EXISTS (
      SELECT FROM public.workspace_schemas w JOIN pg_namespace n ON n.nspname = w.schema_name
      JOIN pg_class p ON p.relnamespace = n.oid AND p.relname = 'projects'
      JOIN pg_class t ON t.relnamespace = n.oid AND t.relname = 'tasks'
      WHERE w.organization_id = org AND w.schema_name = ns AND n.nspowner = current_user::regrole
        AND p.relowner = n.nspowner AND t.relowner = n.nspowner AND p.relkind = 'r' AND t.relkind = 'r'
    ) THEN RAISE EXCEPTION 'Invalid workspace binding'; END IF;
    IF to_regclass(format('%I.entity_keys', ns)) IS NOT NULL THEN
      PERFORM public.workspace_key_schema(org);
      IF NOT EXISTS (SELECT FROM pg_trigger
        WHERE tgrelid = format('%I.entity_keys', ns)::regclass
          AND tgfoid = 'public.guard_workspace_keys()'::regprocedure AND tgenabled = 'O')
        OR (SELECT count(*) FROM pg_constraint
          WHERE conrelid IN (format('%I.tasks', ns)::regclass, format('%I.projects', ns)::regclass)
            AND contype = 'f' AND convalidated AND confrelid = format('%I.entity_keys', ns)::regclass
            AND conname IN ('workspace_task_identity', 'workspace_project_identity')) <> 2
      THEN RAISE EXCEPTION 'Incomplete identity binding'; END IF;
      RETURN;
    END IF;
  ELSE
    EXECUTE format('CREATE SCHEMA %I', ns);
    EXECUTE format('CREATE TABLE %I.projects (
      LIKE public.projects INCLUDING ALL,
      extension_version integer NOT NULL DEFAULT 0,
      CHECK (organization_id = %L))', ns, org);
    EXECUTE format('CREATE TABLE %1$I.tasks (
      LIKE public.tasks INCLUDING ALL,
      extension_version integer NOT NULL DEFAULT 0,
      CHECK (organization_id = %2$L),
      FOREIGN KEY (organization_id, project_entity_id) REFERENCES %1$I.projects (organization_id, entity_id),
      FOREIGN KEY (organization_id, project_entity_id, parent_task_entity_id)
        REFERENCES %1$I.tasks (organization_id, project_entity_id, entity_id))', ns, org);
  END IF;

  EXECUTE format($ddl$
    CREATE TABLE %I.entity_keys (
      organization_id text NOT NULL CHECK (organization_id = %L),
      entity_id uuid NOT NULL,
      entity_type public.entity_type NOT NULL,
      access_entity_id uuid NOT NULL,
      actor_entity_id uuid GENERATED ALWAYS AS (CASE WHEN entity_type = 'actor' THEN entity_id END) STORED,
      CHECK (entity_type = 'task' OR access_entity_id = entity_id),
      PRIMARY KEY (organization_id, entity_id),
      UNIQUE (organization_id, entity_id, entity_type),
      UNIQUE (organization_id, entity_id, entity_type, access_entity_id),
      UNIQUE (organization_id, actor_entity_id)
    )
  $ddl$, ns, org);
  EXECUTE format('REVOKE ALL ON %I.entity_keys FROM PUBLIC', ns);
  -- Default grants for the domain tables must never cover this private projection.
  FOR fk IN
    SELECT DISTINCT r.rolname FROM pg_class c
    CROSS JOIN LATERAL aclexplode(c.relacl) a JOIN pg_roles r ON r.oid = a.grantee
    WHERE c.oid = format('%I.entity_keys', ns)::regclass AND a.grantee <> c.relowner
  LOOP
    EXECUTE format('REVOKE ALL ON %I.entity_keys FROM %I', ns, fk.rolname);
  END LOOP;
  EXECUTE format('INSERT INTO %I.entity_keys (organization_id, entity_id, entity_type, access_entity_id)
    SELECT organization_id, entity_id, entity_type, access_entity_id FROM public.entities
    WHERE organization_id = $1 AND entity_type IN (''project'',''task'',''contact'',''company'',''contact_interaction'')
    UNION ALL SELECT organization_id, entity_id, entity_type, entity_id FROM public.actors
    WHERE organization_id = $1', ns) USING org;
  EXECUTE format('CREATE TRIGGER protect_identity BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE
    ON %I.entity_keys FOR EACH STATEMENT EXECUTE FUNCTION public.guard_workspace_keys()', ns);
  EXECUTE format('ALTER TABLE %1$I.projects ADD CONSTRAINT workspace_project_identity
    FOREIGN KEY (organization_id, entity_id, entity_type)
    REFERENCES %1$I.entity_keys (organization_id, entity_id, entity_type) ON DELETE CASCADE', ns);
  EXECUTE format('ALTER TABLE %1$I.tasks ADD CONSTRAINT workspace_task_identity
    FOREIGN KEY (organization_id, entity_id, entity_type, project_entity_id)
    REFERENCES %1$I.entity_keys (organization_id, entity_id, entity_type, access_entity_id)
    ON DELETE CASCADE', ns);
  IF existing THEN
    FOR fk IN
      SELECT c.relname, k.conname, ARRAY(
        SELECT a.attname::text FROM unnest(k.conkey) WITH ORDINALITY col(num, pos)
        JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = col.num ORDER BY col.pos
      ) AS cols FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid
      WHERE c.relnamespace = ns::regnamespace AND c.relname IN ('projects','tasks')
        AND k.contype = 'f' AND k.confrelid = 'public.entities'::regclass
    LOOP
      IF fk.cols <> ARRAY['organization_id','entity_id','entity_type'] AND
        (fk.relname <> 'tasks' OR fk.cols <> ARRAY['organization_id','entity_id','project_entity_id'])
      THEN RAISE EXCEPTION 'Unexpected workspace foreign key: %', fk.conname; END IF;
      EXECUTE format('ALTER TABLE %I.%I DROP CONSTRAINT %I', ns, fk.relname, fk.conname);
    END LOOP;
  END IF;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.drop_workspace_schema() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF OLD.schema_name <> public.workspace_schema_name(OLD.organization_id) OR NOT EXISTS (
    SELECT FROM pg_namespace WHERE nspname = OLD.schema_name AND nspowner = current_user::regrole
  ) THEN RAISE EXCEPTION 'Invalid workspace binding'; END IF;
  IF to_regclass(format('%I.entity_keys', OLD.schema_name)) IS NULL THEN
    EXECUTE format('DROP TABLE %1$I.tasks, %1$I.projects RESTRICT', OLD.schema_name);
  ELSE
    EXECUTE format('DROP TABLE %1$I.tasks, %1$I.projects, %1$I.entity_keys RESTRICT', OLD.schema_name);
  END IF;
  EXECUTE format('DROP SCHEMA %I RESTRICT', OLD.schema_name);
  RETURN OLD;
END
$$;
