-- Retire Tables without activity writers, admission, notifications or outbox messages.
LOCK TABLE entities, data_tables, table_columns, table_rows, table_row_actors,
  table_row_references, agent_subscriptions, agent_object_bindings, agent_work_items,
  agent_sessions, agent_turns, agent_requests, external_inbox_items, external_wake_deliveries,
  organization_apps, user_agents, object_extension_fields, agent_routines IN SHARE MODE;--> statement-breakpoint

-- Other domains, especially task fields and values, must not be silently rewritten.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM object_extension_fields
    WHERE object_key NOT IN ('table', 'table_row') AND (
      definition->'types' ?| ARRAY['table', 'table_row']
      OR definition #> '{reference,target,types}' ?| ARRAY['table', 'table_row']
      OR definition #>> '{reference,target,type}' = 'table'))
    OR EXISTS (SELECT 1 FROM object_extension_references r JOIN entities e
      ON (e.organization_id, e.entity_id) = (r.organization_id, r.referenced_entity_id)
      WHERE r.object_key NOT IN ('table', 'table_row') AND e.entity_type IN ('table', 'table_row')) THEN
    RAISE EXCEPTION 'Cannot remove Tables: change dependent extension fields first';
  END IF;
END $$;--> statement-breakpoint

CREATE TEMP TABLE removed_tables ON COMMIT DROP AS
  SELECT organization_id, entity_id FROM entities WHERE entity_type IN ('table', 'table_row');--> statement-breakpoint
-- The owner approved deletion of these four production routines after a read-only audit.
-- Exact IDs avoid touching task routines or mistaking Markdown tables for app dependencies.
CREATE TEMP TABLE removed_table_routines ON COMMIT DROP AS
  SELECT organization_id, id FROM agent_routines WHERE id IN (
    '01a2247a-43d8-7655-b0a9-977cb4521e37',
    '01a270c9-1c92-7115-b5a5-1ac6429f0935',
    '01a28baa-6540-72c1-917d-d9b24ac72e0a',
    '01a29b18-03fc-71ce-9e6f-d59d4839ee13');--> statement-breakpoint
CREATE TEMP TABLE removed_table_subscriptions ON COMMIT DROP AS
  SELECT s.organization_id, s.id FROM agent_subscriptions s
  WHERE s.entity_types ?| ARRAY['table', 'table_row']
    OR EXISTS (SELECT 1 FROM removed_tables e
      WHERE (e.organization_id, e.entity_id) = (s.organization_id, s.scope_entity_id))
    OR EXISTS (SELECT 1 FROM agent_object_bindings b
      WHERE (b.organization_id, b.subscription_id) = (s.organization_id, s.id)
        AND (b.definition_id IN ('table', 'table_row') OR b.definition_entity_id IS NOT NULL
          OR EXISTS (SELECT 1 FROM removed_tables e
            WHERE e.organization_id = b.organization_id AND e.entity_id::text = b.definition_id)));--> statement-breakpoint
CREATE TEMP TABLE removed_table_sessions ON COMMIT DROP AS
  SELECT session.id FROM agent_sessions session
  WHERE EXISTS (SELECT 1 FROM removed_table_subscriptions s WHERE s.organization_id = session.organization_id
      AND session.key = 'subscription:' || s.id::text)
    OR EXISTS (SELECT 1 FROM removed_table_routines r WHERE r.organization_id = session.organization_id
      AND session.key = 'routine:' || r.id::text);--> statement-breakpoint
CREATE TEMP TABLE removed_table_requests ON COMMIT DROP AS
  SELECT r.id FROM agent_requests r
  WHERE r.kind = 'proposal' AND r.status = 'pending' AND (
    r.proposed_action->>'tool' IN
      ('create_table', 'update_table', 'mutate_table_rows', 'delete_table_rows', 'share_table')
    OR r.proposed_action #>> '{input,recordType}' IN ('table', 'table_row')
    OR r.proposed_action #> '{input,recordTypes}' ?| ARRAY['table', 'table_row']
    OR r.proposed_action #>> '{input,entityType}' IN ('table', 'table_row')
    OR r.proposed_action #>> '{input,objectKey}' IN ('table', 'table_row')
    OR EXISTS (SELECT 1 FROM removed_tables e WHERE e.organization_id = r.organization_id AND (
      r.target_basis->'entities' ? e.entity_id::text
      OR r.proposed_action #>> '{input,recordId}' = e.entity_id::text
      OR r.proposed_action #>> '{input,tableId}' = e.entity_id::text
      OR r.proposed_action #>> '{input,scopeId}' = e.entity_id::text
      OR r.proposed_action #>> '{input,definitionId}' = e.entity_id::text
      OR r.proposed_action #> '{input,recordIds}' ? e.entity_id::text))
    OR EXISTS (SELECT 1 FROM removed_table_subscriptions s WHERE s.organization_id = r.organization_id
      AND r.proposed_action #>> '{input,subscriptionId}' = s.id::text)
    OR EXISTS (SELECT 1 FROM removed_table_routines routine WHERE routine.organization_id = r.organization_id
      AND r.proposed_action #>> '{input,routineId}' = routine.id::text)
  );--> statement-breakpoint
UPDATE agent_requests SET status = 'expired', resolved_at = now(), delivered_at = now()
  WHERE id IN (SELECT id FROM removed_table_requests);--> statement-breakpoint
UPDATE agent_work_items w SET status = 'dropped', reason = 'Tables app removed'
  WHERE w.status IN ('pending', 'submitted', 'confirmed_unconsumed', 'uncertain') AND (
    EXISTS (SELECT 1 FROM removed_table_subscriptions s WHERE s.organization_id = w.organization_id
      AND w.source_ref->>'subscriptionId' = s.id::text)
    OR w.session_id IN (SELECT id FROM removed_table_sessions)
    OR EXISTS (SELECT 1 FROM removed_table_routines r WHERE r.organization_id = w.organization_id
      AND w.source = 'routine' AND w.source_ref->>'routineId' = r.id::text)
    OR EXISTS (SELECT 1 FROM removed_tables e WHERE e.organization_id = w.organization_id
      AND w.source = 'record_event' AND w.source_ref->>'entityId' = e.entity_id::text)
    OR w.source_ref->>'requestId' IN (SELECT id::text FROM removed_table_requests)
  );--> statement-breakpoint
UPDATE agent_turns t SET status = 'cancelled', auto_continue = false, finished_at = now(),
    lease_device_id = NULL, lease_expires_at = NULL, attention_reason = NULL,
    collaboration_state = CASE WHEN collaboration_state = 'active' THEN 'stopped' ELSE collaboration_state END
  WHERE t.session_id IN (SELECT id FROM removed_table_sessions)
    AND t.status IN ('assigned', 'running', 'waiting', 'stopping', 'needs_attention');--> statement-breakpoint
UPDATE agent_sessions session SET status = 'closed', updated_at = now()
  WHERE session.id IN (SELECT id FROM removed_table_sessions)
    AND session.status IN ('idle', 'working');--> statement-breakpoint
DELETE FROM external_wake_deliveries d USING external_inbox_items i, removed_table_subscriptions s
  WHERE d.item_id = i.id AND i.organization_id = s.organization_id
    AND i.source_ref->>'subscriptionId' = s.id::text;--> statement-breakpoint
UPDATE external_inbox_items i SET state = 'handled', handled_at = now(), revision = revision + 1
  FROM removed_table_subscriptions s WHERE i.organization_id = s.organization_id AND i.state = 'unhandled'
    AND i.source_ref->>'subscriptionId' = s.id::text;--> statement-breakpoint
DELETE FROM external_wake_deliveries d USING external_inbox_items i, removed_table_routines r
  WHERE d.item_id = i.id AND i.organization_id = r.organization_id
    AND i.source_ref->>'routineId' = r.id::text;--> statement-breakpoint
UPDATE external_inbox_items i SET state = 'handled', handled_at = now(), revision = revision + 1
  FROM removed_table_routines r WHERE i.organization_id = r.organization_id AND i.state = 'unhandled'
    AND i.source_ref->>'routineId' = r.id::text;--> statement-breakpoint
DELETE FROM agent_routines r USING removed_table_routines retired
  WHERE (r.organization_id, r.id) = (retired.organization_id, retired.id);--> statement-breakpoint
-- Remove mixed watches too, rather than broadening them by emptying their type filters.
DELETE FROM agent_subscriptions s USING removed_table_subscriptions retired
  WHERE (s.organization_id, s.id) = (retired.organization_id, retired.id);--> statement-breakpoint
DELETE FROM idempotent_requests r WHERE r.operation IN
    ('create_table', 'update_table', 'mutate_table_rows', 'delete_table_rows', 'table_access', 'share_table')
  OR EXISTS (SELECT 1 FROM removed_tables e
    WHERE (e.organization_id, e.entity_id) = (r.organization_id, r.entity_id));--> statement-breakpoint
UPDATE entity_activity a SET related_entity_id = NULL FROM removed_tables e
  WHERE (a.organization_id, a.related_entity_id) = (e.organization_id, e.entity_id);--> statement-breakpoint
DELETE FROM record_sidebar_scopes WHERE entity_type IN ('table', 'table_row');--> statement-breakpoint
DELETE FROM object_variant_catalogs WHERE object_key IN ('table', 'table_row') OR scope_entity_type = 'table';--> statement-breakpoint
DELETE FROM object_extension_schemas WHERE object_key IN ('table', 'table_row');--> statement-breakpoint
DELETE FROM table_row_references;--> statement-breakpoint
UPDATE data_tables SET primary_column_id = NULL WHERE primary_column_id IS NOT NULL;--> statement-breakpoint
DELETE FROM entities WHERE entity_type IN ('table', 'table_row');--> statement-breakpoint
DELETE FROM organization_apps WHERE app_id = 'tables';--> statement-breakpoint
UPDATE user_agents SET disabled_apps = disabled_apps - 'tables' WHERE disabled_apps ? 'tables';--> statement-breakpoint
ALTER TABLE agent_object_bindings DROP CONSTRAINT
  agent_object_bindings_definition_organization_id_definition_entity_id_data_tables_organization_id_entity_id_fk;--> statement-breakpoint
DROP TABLE table_row_references, table_row_actors, table_rows, table_columns, data_tables;--> statement-breakpoint

-- As in 0099, restore the same composite keys after replacing the shared enum.
-- Preserve task values, indexes and constraints, and remove only the retired labels.
ALTER TABLE object_variant_catalogs DROP CONSTRAINT object_variant_catalogs_scope_check;--> statement-breakpoint
DROP INDEX entities_library_idx, entities_task_updated_idx;--> statement-breakpoint
DO $$
DECLARE
  item record;
  restore_keys text[] := '{}';
  restore_columns text[] := '{}';
  expression text;
  ddl text;
BEGIN
  FOR item IN
    SELECT c.conrelid::regclass AS tbl, c.conname, pg_get_constraintdef(c.oid) AS definition
    FROM pg_constraint c WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace
      AND (c.confrelid = 'entities'::regclass OR EXISTS (
        SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.conrelid
          AND a.attnum = ANY(c.conkey) AND a.atttypid = 'entity_type'::regtype))
    ORDER BY (c.confdeltype = 'c') DESC, c.oid
  LOOP
    restore_keys := array_append(restore_keys, format('ALTER TABLE %s ADD CONSTRAINT %I %s',
      item.tbl, item.conname, item.definition));
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', item.tbl, item.conname);
  END LOOP;
  FOR item IN
    SELECT a.attrelid::regclass AS tbl, a.attname, a.attnotnull, pg_get_expr(d.adbin, d.adrelid) AS expression
    FROM pg_attribute a JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    JOIN pg_class t ON t.oid = a.attrelid
    WHERE t.relnamespace = 'public'::regnamespace AND a.atttypid = 'entity_type'::regtype AND a.attgenerated = 's'
  LOOP
    expression := CASE
      WHEN item.tbl = 'object_variant_catalogs'::regclass AND item.attname = 'scope_entity_type'
        THEN 'CASE WHEN object_key = ''task'' THEN ''project''::entity_type ELSE NULL::entity_type END'
      WHEN item.tbl = 'object_extension_references'::regclass AND item.attname = 'referenced_entity_type'
        THEN 'NULL::entity_type'
      ELSE item.expression END;
    restore_columns := array_append(restore_columns, format(
      'ALTER TABLE %s ADD COLUMN %I entity_type GENERATED ALWAYS AS (%s) STORED %s',
      item.tbl, item.attname, expression, CASE WHEN item.attnotnull THEN 'NOT NULL' ELSE '' END));
    EXECUTE format('ALTER TABLE %s DROP COLUMN %I', item.tbl, item.attname);
  END LOOP;
  ALTER TYPE entity_type RENAME TO old_entity_type;
  CREATE TYPE entity_type AS ENUM ('actor', 'contact', 'contact_interaction', 'project', 'task',
    'company', 'calendar', 'calendar_event', 'file', 'file_folder', 'channel');
  FOR item IN
    SELECT a.attrelid::regclass AS tbl, a.attname FROM pg_attribute a JOIN pg_class t ON t.oid = a.attrelid
    WHERE t.relnamespace = 'public'::regnamespace AND t.relkind = 'r' AND a.atttypid = 'old_entity_type'::regtype
  LOOP
    EXECUTE format('ALTER TABLE %s ALTER COLUMN %I TYPE entity_type USING %I::text::entity_type',
      item.tbl, item.attname, item.attname);
  END LOOP;
  DROP TYPE old_entity_type;
  FOREACH ddl IN ARRAY restore_columns LOOP EXECUTE ddl; END LOOP;
  FOREACH ddl IN ARRAY restore_keys LOOP EXECUTE ddl; END LOOP;
END $$;--> statement-breakpoint
CREATE INDEX entities_library_idx ON entities (organization_id, entity_id)
  WHERE entity_type IN ('file', 'file_folder') AND deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX entities_task_updated_idx ON entities (organization_id, updated_at, entity_id)
  WHERE entity_type = 'task';--> statement-breakpoint
ALTER TABLE object_variant_catalogs ADD CONSTRAINT object_variant_catalogs_scope_check
  CHECK (scope_entity_type IS NOT NULL AND scope_id <> '00000000-0000-0000-0000-000000000000'::uuid);
