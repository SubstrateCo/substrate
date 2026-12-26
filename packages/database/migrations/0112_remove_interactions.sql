-- Retire Interactions without activity writers, admission, notifications or outbox messages.
-- Preserve workspace function ownership and ACLs while updating workspace definitions in place.
DO $$
BEGIN
  IF EXISTS (
    SELECT FROM pg_catalog.pg_proc WHERE oid IN (
      'public.route_workspace_key()'::regprocedure,
      'public.remove_workspace_keys()'::regprocedure,
      'public.provision_workspace_tables(text,text)'::regprocedure,
      'public.provision_workspace_contacts(text,text)'::regprocedure,
      'public.workspace_contact_tables()'::regprocedure,
      'public.add_workspace_fields()'::regprocedure,
      'public.guard_workspace_field()'::regprocedure
    ) AND proowner <> current_user::regrole
  ) THEN RAISE EXCEPTION 'Run workspace migrations as the identity owner'; END IF;
END
$$;--> statement-breakpoint

LOCK TABLE entities, contact_interactions, interaction_participants, calendars, calendar_events,
  agent_subscriptions, agent_object_bindings, agent_work_items, agent_sessions, agent_turns,
  agent_requests, external_inbox_items, external_wake_deliveries, organization_apps, user_agents,
  object_extension_fields, object_extension_references, agent_routines, workspace_schemas
  IN SHARE MODE;--> statement-breakpoint

-- Other domains must not be silently rewritten if custom fields depend on interactions.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM object_extension_fields
    WHERE object_key <> 'contact_interaction' AND (
      definition->'types' ? 'contact_interaction'
      OR definition #> '{reference,target,types}' ? 'contact_interaction'
      OR definition #>> '{reference,target,type}' = 'contact_interaction'))
    OR EXISTS (SELECT 1 FROM object_extension_references r JOIN entities e
      ON (e.organization_id, e.entity_id) = (r.organization_id, r.referenced_entity_id)
      WHERE r.object_key <> 'contact_interaction' AND e.entity_type = 'contact_interaction') THEN
    RAISE EXCEPTION 'Cannot remove Interactions: change dependent extension fields first';
  END IF;
END $$;--> statement-breakpoint

CREATE TEMP TABLE removed_interactions ON COMMIT DROP AS
  SELECT organization_id, entity_id FROM entities WHERE entity_type = 'contact_interaction';--> statement-breakpoint
-- The owner approved deletion of these two production routines after a read-only audit.
-- Exact IDs preserve unrelated review routines.
CREATE TEMP TABLE removed_interaction_routines ON COMMIT DROP AS
  SELECT organization_id, id FROM agent_routines WHERE id IN (
    '01a2244b-eed2-7388-a3d7-c0b5fdfadff8',
    '01a2244b-eed3-739b-99d4-90986f151984');--> statement-breakpoint
CREATE TEMP TABLE removed_interaction_subscriptions ON COMMIT DROP AS
  SELECT s.organization_id, s.id FROM agent_subscriptions s
  WHERE s.entity_types ? 'contact_interaction'
    OR EXISTS (SELECT 1 FROM removed_interactions e
      WHERE (e.organization_id, e.entity_id) = (s.organization_id, s.scope_entity_id))
    OR EXISTS (SELECT 1 FROM agent_object_bindings b
      WHERE (b.organization_id, b.subscription_id) = (s.organization_id, s.id)
        AND b.definition_id = 'contact_interaction');--> statement-breakpoint
CREATE TEMP TABLE removed_interaction_sessions ON COMMIT DROP AS
  SELECT session.id FROM agent_sessions session
  WHERE EXISTS (SELECT 1 FROM removed_interaction_subscriptions s WHERE s.organization_id = session.organization_id
      AND session.key = 'subscription:' || s.id::text)
    OR EXISTS (SELECT 1 FROM removed_interaction_routines r WHERE r.organization_id = session.organization_id
      AND session.key = 'routine:' || r.id::text);--> statement-breakpoint
CREATE TEMP TABLE removed_interaction_requests ON COMMIT DROP AS
  SELECT r.id FROM agent_requests r
  WHERE r.kind = 'proposal' AND r.status = 'pending' AND (
    r.proposed_action->>'tool' IN (
      'create_interaction', 'update_interaction', 'delete_interaction',
      'publish_interaction', 'create_interactions', 'update_interactions')
    OR r.proposed_action #>> '{input,recordType}' = 'contact_interaction'
    OR r.proposed_action #> '{input,recordTypes}' ? 'contact_interaction'
    OR r.proposed_action #>> '{input,entityType}' = 'contact_interaction'
    OR r.proposed_action #>> '{input,objectKey}' = 'contact_interaction'
    OR r.proposed_action #>> '{input,definitionId}' = 'contact_interaction'
    OR (r.proposed_action->>'tool' = 'update_companies' AND EXISTS (
      SELECT 1 FROM jsonb_array_elements(coalesce(r.proposed_action #> '{input,updates}', '[]'::jsonb)) u
      WHERE (u->'changes') ? 'knowledge'))
    OR EXISTS (SELECT 1 FROM removed_interactions e WHERE e.organization_id = r.organization_id AND (
      r.target_basis->'entities' ? e.entity_id::text
      OR r.proposed_action #>> '{input,recordId}' = e.entity_id::text
      OR r.proposed_action #>> '{input,entityId}' = e.entity_id::text
      OR r.proposed_action #> '{input,recordIds}' ? e.entity_id::text))
    OR EXISTS (SELECT 1 FROM removed_interaction_subscriptions s WHERE s.organization_id = r.organization_id
      AND r.proposed_action #>> '{input,subscriptionId}' = s.id::text)
    OR EXISTS (SELECT 1 FROM removed_interaction_routines routine WHERE routine.organization_id = r.organization_id
      AND r.proposed_action #>> '{input,routineId}' = routine.id::text)
  );--> statement-breakpoint

UPDATE agent_requests SET status = 'expired', resolved_at = now(), delivered_at = now()
  WHERE id IN (SELECT id FROM removed_interaction_requests);--> statement-breakpoint
UPDATE agent_work_items w SET status = 'dropped', reason = 'Interactions app removed'
  WHERE w.status IN ('pending', 'submitted', 'confirmed_unconsumed', 'uncertain') AND (
    EXISTS (SELECT 1 FROM removed_interaction_subscriptions s WHERE s.organization_id = w.organization_id
      AND w.source_ref->>'subscriptionId' = s.id::text)
    OR w.session_id IN (SELECT id FROM removed_interaction_sessions)
    OR EXISTS (SELECT 1 FROM removed_interaction_routines r WHERE r.organization_id = w.organization_id
      AND w.source = 'routine' AND w.source_ref->>'routineId' = r.id::text)
    OR EXISTS (SELECT 1 FROM removed_interactions e WHERE e.organization_id = w.organization_id
      AND w.source = 'record_event' AND w.source_ref->>'entityId' = e.entity_id::text)
    OR w.source_ref->>'requestId' IN (SELECT id::text FROM removed_interaction_requests)
  );--> statement-breakpoint
UPDATE agent_turns t SET status = 'cancelled', auto_continue = false, finished_at = now(),
    lease_device_id = NULL, lease_expires_at = NULL, attention_reason = NULL,
    collaboration_state = CASE WHEN collaboration_state = 'active' THEN 'stopped' ELSE collaboration_state END
  WHERE t.session_id IN (SELECT id FROM removed_interaction_sessions)
    AND t.status IN ('assigned', 'running', 'waiting', 'stopping', 'needs_attention');--> statement-breakpoint
UPDATE agent_sessions session SET status = 'closed', updated_at = now()
  WHERE session.id IN (SELECT id FROM removed_interaction_sessions)
    AND session.status IN ('idle', 'working');--> statement-breakpoint
DELETE FROM external_wake_deliveries d USING external_inbox_items i, removed_interaction_subscriptions s
  WHERE d.item_id = i.id AND i.organization_id = s.organization_id
    AND i.source_ref->>'subscriptionId' = s.id::text;--> statement-breakpoint
UPDATE external_inbox_items i SET state = 'handled', handled_at = now(), revision = revision + 1
  FROM removed_interaction_subscriptions s WHERE i.organization_id = s.organization_id AND i.state = 'unhandled'
    AND i.source_ref->>'subscriptionId' = s.id::text;--> statement-breakpoint
DELETE FROM external_wake_deliveries d USING external_inbox_items i, removed_interaction_routines r
  WHERE d.item_id = i.id AND i.organization_id = r.organization_id
    AND i.source_ref->>'routineId' = r.id::text;--> statement-breakpoint
UPDATE external_inbox_items i SET state = 'handled', handled_at = now(), revision = revision + 1
  FROM removed_interaction_routines r WHERE i.organization_id = r.organization_id AND i.state = 'unhandled'
    AND i.source_ref->>'routineId' = r.id::text;--> statement-breakpoint
DELETE FROM agent_routines r USING removed_interaction_routines retired
  WHERE (r.organization_id, r.id) = (retired.organization_id, retired.id);--> statement-breakpoint
-- Remove mixed watches too, rather than broadening them by emptying their type filters.
DELETE FROM agent_subscriptions s USING removed_interaction_subscriptions retired
  WHERE (s.organization_id, s.id) = (retired.organization_id, retired.id);--> statement-breakpoint

DELETE FROM idempotent_requests r WHERE r.operation IN (
    'create_interaction', 'update_interaction', 'delete_interaction',
    'publish_interaction', 'publish_contact_interaction',
    'create_interactions', 'update_interactions')
  OR EXISTS (SELECT 1 FROM removed_interactions e
    WHERE (e.organization_id, e.entity_id) = (r.organization_id, r.entity_id));--> statement-breakpoint
DELETE FROM entity_activity WHERE action IN ('interaction_created', 'interaction_updated', 'interaction_deleted');--> statement-breakpoint
UPDATE entity_activity a SET related_entity_id = NULL FROM removed_interactions e
  WHERE (a.organization_id, a.related_entity_id) = (e.organization_id, e.entity_id);--> statement-breakpoint
DELETE FROM record_sidebar_scopes WHERE entity_type = 'contact_interaction';--> statement-breakpoint
DELETE FROM object_variant_catalogs WHERE object_key = 'contact_interaction' OR scope_entity_type = 'contact_interaction';--> statement-breakpoint
DELETE FROM object_extension_schemas WHERE object_key = 'contact_interaction';--> statement-breakpoint
DELETE FROM object_extension_values WHERE object_key = 'contact_interaction';--> statement-breakpoint
-- Cascades remove workspace entity_keys, workspace interaction rows, links, references, activity, grants, notices.
DELETE FROM entities WHERE entity_type = 'contact_interaction';--> statement-breakpoint
DELETE FROM organization_apps WHERE app_id = 'interactions';--> statement-breakpoint
UPDATE user_agents SET disabled_apps = disabled_apps - 'interactions' WHERE disabled_apps ? 'interactions';--> statement-breakpoint

-- Drop interaction tables from every provisioned workspace schema before dropping the public templates.
DO $$
DECLARE
  ws record;
BEGIN
  FOR ws IN SELECT schema_name FROM public.workspace_schemas LOOP
    IF to_regclass(format('%I.interaction_participants', ws.schema_name)) IS NOT NULL THEN
      EXECUTE format('DROP TABLE %I.interaction_participants RESTRICT', ws.schema_name);
    END IF;
    IF to_regclass(format('%I.contact_interactions', ws.schema_name)) IS NOT NULL THEN
      EXECUTE format('DROP TABLE %I.contact_interactions RESTRICT', ws.schema_name);
    END IF;
  END LOOP;
END $$;--> statement-breakpoint

DROP TABLE public.interaction_participants, public.contact_interactions RESTRICT;--> statement-breakpoint
DROP TYPE public.contact_interaction_kind, public.contact_interaction_origin, public.interaction_participant_role;--> statement-breakpoint
DROP INDEX public.idempotent_publication_message_unique;--> statement-breakpoint
DROP INDEX public.calendar_events_completion_idx;--> statement-breakpoint
ALTER TABLE public.calendar_events DROP COLUMN interactions_recorded_at;--> statement-breakpoint
ALTER TABLE public.calendars DROP COLUMN records_interactions, DROP COLUMN interactions_from;--> statement-breakpoint

-- Update workspace schema functions in place to preserve ownership and ACLs.
CREATE OR REPLACE FUNCTION public.workspace_contact_tables() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT ARRAY['contacts', 'companies', 'contact_identifiers',
    'contact_addresses', 'contact_urls', 'contact_affiliations']
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.remove_workspace_keys() RETURNS trigger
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
      entity_type IN ('project','task','contact','company')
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
$$;--> statement-breakpoint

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
    WHERE organization_id = $1 AND entity_type IN (''project'',''task'',''contact'',''company'')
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
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.provision_workspace_contacts(org text, ns text) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM public.provision_workspace_tables(org, ns);
  IF public.workspace_contacts_present(org, ns) THEN RETURN; END IF;
  UPDATE public.workspace_schemas SET contacts_provisioned = true
  WHERE organization_id = org AND schema_name = ns AND NOT contacts_provisioned;
  IF NOT FOUND THEN RAISE EXCEPTION 'Workspace contact binding changed'; END IF;

  -- LIKE assigns new names to indexes. Preserve the names used to classify write errors.
  EXECUTE format($ddl$
    CREATE TABLE %1$I.contacts (
      LIKE public.contacts INCLUDING ALL EXCLUDING INDEXES,
      extension_version integer NOT NULL DEFAULT 0,
      CONSTRAINT workspace_contact_organization CHECK (organization_id = %2$L),
      PRIMARY KEY (entity_id),
      CONSTRAINT contacts_organization_entity_unique UNIQUE (organization_id, entity_id),
      FOREIGN KEY (organization_id, entity_id, entity_type)
        REFERENCES %1$I.entity_keys (organization_id, entity_id, entity_type) ON DELETE CASCADE
    );
    CREATE TABLE %1$I.companies (
      LIKE public.companies INCLUDING ALL EXCLUDING INDEXES,
      extension_version integer NOT NULL DEFAULT 0,
      CONSTRAINT workspace_contact_organization CHECK (organization_id = %2$L),
      PRIMARY KEY (entity_id),
      CONSTRAINT companies_organization_id_entity_id_unique UNIQUE (organization_id, entity_id),
      FOREIGN KEY (organization_id, entity_id, entity_type)
        REFERENCES %1$I.entity_keys (organization_id, entity_id, entity_type) ON DELETE CASCADE
    );

    CREATE TABLE %1$I.contact_identifiers (
      LIKE public.contact_identifiers INCLUDING ALL EXCLUDING INDEXES,
      CONSTRAINT workspace_contact_organization CHECK (organization_id = %2$L),
      PRIMARY KEY (id),
      FOREIGN KEY (organization_id, contact_entity_id)
        REFERENCES %1$I.contacts (organization_id, entity_id) ON DELETE CASCADE
    );
    CREATE UNIQUE INDEX contact_identifiers_value_unique ON %1$I.contact_identifiers
      (organization_id, contact_entity_id, type, coalesce(normalized_value, value), coalesce(extension, ''));
    CREATE UNIQUE INDEX contact_identifiers_primary_unique ON %1$I.contact_identifiers
      (organization_id, contact_entity_id, type) WHERE is_primary;
    CREATE INDEX contact_identifiers_lookup_idx ON %1$I.contact_identifiers
      (organization_id, type, normalized_value);

    CREATE TABLE %1$I.contact_addresses (
      LIKE public.contact_addresses INCLUDING ALL EXCLUDING INDEXES,
      CONSTRAINT workspace_contact_organization CHECK (organization_id = %2$L),
      PRIMARY KEY (id),
      FOREIGN KEY (organization_id, contact_entity_id)
        REFERENCES %1$I.contacts (organization_id, entity_id) ON DELETE CASCADE
    );
    CREATE INDEX contact_addresses_contact_idx ON %1$I.contact_addresses (organization_id, contact_entity_id);
    CREATE UNIQUE INDEX contact_addresses_primary_unique ON %1$I.contact_addresses
      (organization_id, contact_entity_id) WHERE is_primary;

    CREATE TABLE %1$I.contact_urls (
      LIKE public.contact_urls INCLUDING ALL EXCLUDING INDEXES,
      CONSTRAINT workspace_contact_organization CHECK (organization_id = %2$L),
      PRIMARY KEY (id),
      FOREIGN KEY (organization_id, contact_entity_id)
        REFERENCES %1$I.contacts (organization_id, entity_id) ON DELETE CASCADE
    );
    CREATE UNIQUE INDEX contact_urls_value_unique ON %1$I.contact_urls (organization_id, contact_entity_id, url);
    CREATE UNIQUE INDEX contact_urls_primary_unique ON %1$I.contact_urls
      (organization_id, contact_entity_id) WHERE is_primary;

    CREATE TABLE %1$I.contact_affiliations (
      LIKE public.contact_affiliations INCLUDING ALL EXCLUDING INDEXES,
      CONSTRAINT workspace_contact_organization CHECK (organization_id = %2$L),
      PRIMARY KEY (id),
      CONSTRAINT contact_affiliations_organization_id_contact_entity_id_company_
        UNIQUE (organization_id, contact_entity_id, company_entity_id),
      FOREIGN KEY (organization_id, contact_entity_id)
        REFERENCES %1$I.contacts (organization_id, entity_id) ON DELETE CASCADE,
      FOREIGN KEY (organization_id, company_entity_id)
        REFERENCES %1$I.companies (organization_id, entity_id) ON DELETE CASCADE
    );
    CREATE INDEX contact_affiliations_company_idx ON %1$I.contact_affiliations (organization_id, company_entity_id);
    CREATE UNIQUE INDEX contact_affiliations_primary_unique ON %1$I.contact_affiliations
      (organization_id, contact_entity_id) WHERE is_primary;
  $ddl$, ns, org);
END
$$;--> statement-breakpoint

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
      FROM added_fields WHERE object_key IN ('task','project','contact','company')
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
      WHEN 'contact' THEN 'contacts' WHEN 'company' THEN 'companies' END;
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
$$;--> statement-breakpoint

-- Replace the shared entity_type enum across public and every workspace schema.
DROP TRIGGER workspace_entity_insert ON public.entities;--> statement-breakpoint
DROP TRIGGER workspace_entity_update ON public.entities;--> statement-breakpoint
DROP TRIGGER guard_workspace_field ON public.object_extension_fields;--> statement-breakpoint
ALTER TABLE public.object_variant_catalogs DROP CONSTRAINT object_variant_catalogs_scope_check;--> statement-breakpoint
DROP INDEX public.entities_library_idx, public.entities_task_updated_idx;--> statement-breakpoint
DO $$
DECLARE
  item record;
  restore_keys text[] := '{}';
  restore_uniques text[] := '{}';
  restore_checks text[] := '{}';
  restore_columns text[] := '{}';
  ddl text;
BEGIN
  -- Capture and drop all foreign keys referencing public.entities, workspace entity_keys,
  -- or any column of type public.entity_type across public and provisioned workspace schemas.
  FOR item IN
    SELECT c.conrelid::regclass AS tbl, c.conname, pg_get_constraintdef(c.oid) AS definition
    FROM pg_constraint c
    JOIN pg_class rel ON rel.oid = c.conrelid
    WHERE c.contype = 'f'
      AND (rel.relnamespace = 'public'::regnamespace OR rel.relnamespace IN (
        SELECT n.oid FROM public.workspace_schemas ws JOIN pg_namespace n ON n.nspname = ws.schema_name
      ))
      AND (c.confrelid = 'public.entities'::regclass
        OR EXISTS (
          SELECT 1 FROM pg_class frel
          WHERE frel.oid = c.confrelid AND frel.relname = 'entity_keys'
            AND frel.relnamespace IN (
              SELECT n.oid FROM public.workspace_schemas ws JOIN pg_namespace n ON n.nspname = ws.schema_name
            )
        )
        OR EXISTS (
          SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.conrelid
            AND a.attnum = ANY(c.conkey) AND a.atttypid = 'public.entity_type'::regtype
        ))
    ORDER BY (c.confdeltype = 'c') DESC, c.oid
  LOOP
    restore_keys := array_append(restore_keys, format('ALTER TABLE %s ADD CONSTRAINT %I %s',
      item.tbl, item.conname, item.definition));
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', item.tbl, item.conname);
  END LOOP;

  -- Capture and drop CHECK constraints that depend on public.entity_type.
  FOR item IN
    SELECT DISTINCT c.conrelid::regclass AS tbl, c.conname, pg_get_constraintdef(c.oid) AS definition, c.oid
    FROM pg_constraint c
    JOIN pg_depend d ON d.classid = 'pg_constraint'::regclass AND d.objid = c.oid
    WHERE c.contype = 'c' AND d.refobjid = 'public.entity_type'::regtype
    ORDER BY c.oid
  LOOP
    restore_checks := array_append(restore_checks, format('ALTER TABLE %s ADD CONSTRAINT %I %s',
      item.tbl, item.conname, item.definition));
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', item.tbl, item.conname);
  END LOOP;

  -- Capture and drop UNIQUE constraints on generated columns depending on entity_type (actor_entity_id).
  FOR item IN
    SELECT DISTINCT c.conrelid::regclass AS tbl, c.conname, pg_get_constraintdef(c.oid) AS definition, c.oid
    FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey)
    JOIN pg_attrdef ad ON ad.adrelid = a.attrelid AND ad.adnum = a.attnum
    JOIN pg_depend d ON d.classid = 'pg_attrdef'::regclass AND d.objid = ad.oid
    WHERE c.contype = 'u' AND a.attgenerated = 's' AND d.refobjid = 'public.entity_type'::regtype
    ORDER BY c.oid
  LOOP
    restore_uniques := array_append(restore_uniques, format('ALTER TABLE %s ADD CONSTRAINT %I %s',
      item.tbl, item.conname, item.definition));
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', item.tbl, item.conname);
  END LOOP;

  -- Capture and drop all stored generated columns whose type or expression depends on public.entity_type.
  FOR item IN
    SELECT DISTINCT a.attrelid::regclass AS tbl, a.attname, a.attnotnull,
      format_type(a.atttypid, a.atttypmod) AS coltype,
      pg_get_expr(d.adbin, d.adrelid) AS expression,
      a.attrelid, a.attnum
    FROM pg_attribute a
    JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    JOIN pg_class t ON t.oid = a.attrelid
    WHERE a.attgenerated = 's'
      AND (t.relnamespace = 'public'::regnamespace OR t.relnamespace IN (
        SELECT n.oid FROM public.workspace_schemas ws JOIN pg_namespace n ON n.nspname = ws.schema_name
      ))
      AND (a.atttypid = 'public.entity_type'::regtype OR EXISTS (
        SELECT 1 FROM pg_depend dep
        WHERE dep.classid = 'pg_attrdef'::regclass AND dep.objid = d.oid
          AND dep.refobjid = 'public.entity_type'::regtype
      ))
    ORDER BY a.attrelid, a.attnum
  LOOP
    restore_columns := array_append(restore_columns, format(
      'ALTER TABLE %s ADD COLUMN %I %s GENERATED ALWAYS AS (%s) STORED %s',
      item.tbl, item.attname, item.coltype, item.expression,
      CASE WHEN item.attnotnull THEN 'NOT NULL' ELSE '' END));
    EXECUTE format('ALTER TABLE %s DROP COLUMN %I', item.tbl, item.attname);
  END LOOP;

  ALTER TYPE public.entity_type RENAME TO old_entity_type;
  CREATE TYPE public.entity_type AS ENUM ('actor', 'contact', 'project', 'task',
    'company', 'calendar', 'calendar_event', 'file', 'file_folder', 'channel');

  FOR item IN
    SELECT a.attrelid::regclass AS tbl, a.attname
    FROM pg_attribute a
    JOIN pg_class t ON t.oid = a.attrelid
    WHERE t.relkind = 'r' AND a.atttypid = 'public.old_entity_type'::regtype
      AND (t.relnamespace = 'public'::regnamespace OR t.relnamespace IN (
        SELECT n.oid FROM public.workspace_schemas ws JOIN pg_namespace n ON n.nspname = ws.schema_name
      ))
  LOOP
    EXECUTE format('ALTER TABLE %s ALTER COLUMN %I TYPE public.entity_type USING %I::text::public.entity_type',
      item.tbl, item.attname, item.attname);
  END LOOP;

  DROP TYPE public.old_entity_type;
  FOREACH ddl IN ARRAY restore_columns LOOP EXECUTE ddl; END LOOP;
  FOREACH ddl IN ARRAY restore_uniques LOOP EXECUTE ddl; END LOOP;
  FOREACH ddl IN ARRAY restore_checks LOOP EXECUTE ddl; END LOOP;
  FOREACH ddl IN ARRAY restore_keys LOOP EXECUTE ddl; END LOOP;
END $$;--> statement-breakpoint

CREATE INDEX entities_library_idx ON public.entities (organization_id, entity_id)
  WHERE entity_type IN ('file', 'file_folder') AND deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX entities_task_updated_idx ON public.entities (organization_id, updated_at, entity_id)
  WHERE entity_type = 'task';--> statement-breakpoint
ALTER TABLE public.object_variant_catalogs ADD CONSTRAINT object_variant_catalogs_scope_check
  CHECK (scope_entity_type IS NOT NULL AND scope_id <> '00000000-0000-0000-0000-000000000000'::uuid);--> statement-breakpoint
CREATE TRIGGER workspace_entity_insert AFTER INSERT ON public.entities FOR EACH ROW
  WHEN (NEW.entity_type IN ('project','task','contact','company'))
  EXECUTE FUNCTION public.route_workspace_key();--> statement-breakpoint
CREATE TRIGGER workspace_entity_update AFTER UPDATE OF organization_id, entity_id, entity_type, access_entity_id
  ON public.entities FOR EACH ROW
  WHEN ((OLD.entity_type IN ('project','task','contact','company','actor')
      OR NEW.entity_type IN ('project','task','contact','company','actor'))
    AND (OLD.organization_id, OLD.entity_id, OLD.entity_type, OLD.access_entity_id) IS DISTINCT FROM
        (NEW.organization_id, NEW.entity_id, NEW.entity_type, NEW.access_entity_id))
  EXECUTE FUNCTION public.route_workspace_key();--> statement-breakpoint
CREATE TRIGGER guard_workspace_field BEFORE UPDATE ON public.object_extension_fields
  FOR EACH ROW WHEN (OLD.object_key IN ('task','project','contact','company')
    OR NEW.object_key IN ('task','project','contact','company'))
  EXECUTE FUNCTION public.guard_workspace_field();
