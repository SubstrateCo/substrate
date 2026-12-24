-- Retire the app without using activity writers, admission, notifications or the outbox.
-- Stop old writers until the schema and all saved filters agree.
LOCK TABLE entities, interfaces, interface_versions, agent_subscriptions, agent_object_bindings,
  agent_work_items, agent_sessions, agent_turns, agent_requests, external_inbox_items, external_wake_deliveries,
  organization_apps, user_agents, table_columns, object_extension_fields
  IN SHARE MODE;--> statement-breakpoint

-- Do not silently delete another app's fields or broaden its allowed reference types.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM table_columns WHERE definition->'types' ? 'interface')
    OR EXISTS (SELECT 1 FROM object_extension_fields
      WHERE definition->'types' ? 'interface'
        OR definition #> '{reference,target,types}' ? 'interface') THEN
    RAISE EXCEPTION 'Cannot remove Interfaces: change record fields that allow interface references first';
  END IF;
END $$;--> statement-breakpoint

CREATE TEMP TABLE removed_interfaces ON COMMIT DROP AS
  SELECT organization_id, entity_id FROM entities WHERE entity_type = 'interface';--> statement-breakpoint
CREATE TEMP TABLE removed_interface_subscriptions ON COMMIT DROP AS
  SELECT s.organization_id, s.id FROM agent_subscriptions s
  WHERE s.entity_types ? 'interface'
    OR EXISTS (SELECT 1 FROM removed_interfaces e
      WHERE (e.organization_id, e.entity_id) = (s.organization_id, s.scope_entity_id))
    OR EXISTS (SELECT 1 FROM agent_object_bindings b
      WHERE (b.organization_id, b.subscription_id) = (s.organization_id, s.id)
        AND b.definition_id = 'interface');--> statement-breakpoint

CREATE TEMP TABLE removed_interface_requests ON COMMIT DROP AS
  SELECT r.id FROM agent_requests r
  WHERE r.kind = 'proposal' AND r.status = 'pending' AND (
    r.proposed_action->>'tool' IN ('create_interface', 'update_interface', 'share_interface')
    OR r.proposed_action #>> '{input,recordType}' = 'interface'
    OR r.proposed_action #> '{input,recordTypes}' ? 'interface'
    OR r.proposed_action #>> '{input,definitionId}' = 'interface'
    OR r.proposed_action #>> '{input,objectKey}' = 'interface'
    OR r.proposed_action #>> '{input,entityType}' = 'interface'
    OR EXISTS (SELECT 1 FROM removed_interfaces e WHERE e.organization_id = r.organization_id
      AND (r.target_basis->'entities' ? e.entity_id::text
        OR r.proposed_action #>> '{input,recordId}' = e.entity_id::text
        OR r.proposed_action #>> '{input,interfaceId}' = e.entity_id::text
        OR r.proposed_action #> '{input,recordIds}' ? e.entity_id::text))
    OR EXISTS (SELECT 1 FROM removed_interface_subscriptions s
      WHERE s.organization_id = r.organization_id
        AND r.proposed_action #>> '{input,subscriptionId}' = s.id::text)
  );--> statement-breakpoint

-- Mark these results delivered: expiring a removed tool must not enqueue an approval-result wake.
UPDATE agent_requests SET status = 'expired', resolved_at = now(), delivered_at = now()
  WHERE status = 'pending' AND id IN (SELECT id FROM removed_interface_requests);--> statement-breakpoint

UPDATE agent_work_items w SET status = 'dropped', reason = 'Interfaces app removed'
  WHERE w.status IN ('pending', 'submitted', 'confirmed_unconsumed', 'uncertain') AND (
    EXISTS (SELECT 1 FROM removed_interface_subscriptions s
      WHERE s.organization_id = w.organization_id
        AND w.source_ref->>'subscriptionId' = s.id::text)
    OR EXISTS (SELECT 1 FROM agent_sessions session JOIN removed_interface_subscriptions s
      ON session.organization_id = s.organization_id AND session.key = 'subscription:' || s.id::text
      WHERE session.id = w.session_id)
    OR EXISTS (SELECT 1 FROM removed_interfaces e
      WHERE e.organization_id = w.organization_id AND w.source = 'record_event'
        AND w.source_ref->>'entityId' = e.entity_id::text)
    OR w.source_ref->>'requestId' IN (SELECT id::text FROM removed_interface_requests)
  );--> statement-breakpoint

UPDATE agent_turns t SET status = 'cancelled', auto_continue = false, finished_at = now(),
    lease_device_id = NULL, lease_expires_at = NULL, attention_reason = NULL,
    collaboration_state = CASE WHEN collaboration_state = 'active' THEN 'stopped' ELSE collaboration_state END
  FROM agent_sessions session, removed_interface_subscriptions s
  WHERE t.session_id = session.id AND session.organization_id = s.organization_id
    AND session.key = 'subscription:' || s.id::text
    AND t.status IN ('assigned', 'running', 'waiting', 'stopping', 'needs_attention');--> statement-breakpoint
UPDATE agent_sessions session SET status = 'closed', updated_at = now()
  FROM removed_interface_subscriptions s
  WHERE session.organization_id = s.organization_id
    AND session.key = 'subscription:' || s.id::text AND session.status IN ('idle', 'working');--> statement-breakpoint

DELETE FROM external_wake_deliveries d USING external_inbox_items i, removed_interface_subscriptions s
  WHERE d.item_id = i.id AND i.organization_id = s.organization_id
    AND i.source_ref->>'subscriptionId' = s.id::text;--> statement-breakpoint
UPDATE external_inbox_items i SET state = 'handled', handled_at = now(), revision = revision + 1
  FROM removed_interface_subscriptions s
  WHERE i.organization_id = s.organization_id AND i.state = 'unhandled'
    AND i.source_ref->>'subscriptionId' = s.id::text;--> statement-breakpoint

-- Remove the whole mixed-type watch too. An empty type list must never become a wider watch.
DELETE FROM agent_subscriptions s USING removed_interface_subscriptions retired
  WHERE (s.organization_id, s.id) = (retired.organization_id, retired.id);--> statement-breakpoint

DELETE FROM idempotent_requests r WHERE r.operation IN
    ('create_interface', 'update_interface', 'interface_access', 'share_interface')
  OR EXISTS (SELECT 1 FROM removed_interfaces e
    WHERE (e.organization_id, e.entity_id) = (r.organization_id, r.entity_id));--> statement-breakpoint
UPDATE entity_activity a SET related_entity_id = NULL
  FROM removed_interfaces e WHERE (a.organization_id, a.related_entity_id) = (e.organization_id, e.entity_id);--> statement-breakpoint
DELETE FROM record_sidebar_scopes WHERE entity_type = 'interface';--> statement-breakpoint
DELETE FROM object_variant_catalogs WHERE object_key = 'interface' OR scope_entity_type = 'interface';--> statement-breakpoint
DELETE FROM object_extension_schemas WHERE object_key = 'interface';--> statement-breakpoint

-- Identity cascades remove versions, grants, links, structured mentions, watches and notices.
-- Message bodies and the records an interface displayed remain unchanged.
DELETE FROM entities WHERE entity_type = 'interface';--> statement-breakpoint
DELETE FROM organization_apps WHERE app_id = 'interfaces';--> statement-breakpoint
UPDATE user_agents SET disabled_apps = disabled_apps - 'interfaces'
  WHERE disabled_apps ? 'interfaces';--> statement-breakpoint
DROP TABLE interface_versions, interfaces;--> statement-breakpoint

-- PostgreSQL cannot drop one enum label. Preserve the composite keys and generated columns,
-- as in 0096, and validate the restored keys in this transaction.
ALTER TABLE object_variant_catalogs DROP CONSTRAINT object_variant_catalogs_scope_check;--> statement-breakpoint
DROP INDEX entities_library_idx, entities_task_updated_idx;--> statement-breakpoint
DO $$
DECLARE
  item record;
  restore_keys text[] := '{}';
  restore_columns text[] := '{}';
  ddl text;
BEGIN
  FOR item IN
    SELECT c.conrelid::regclass AS tbl, c.conname, pg_get_constraintdef(c.oid) AS definition
    FROM pg_constraint c
    WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace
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
    SELECT a.attrelid::regclass AS tbl, a.attname, a.attnotnull,
      pg_get_expr(d.adbin, d.adrelid) AS expression
    FROM pg_attribute a JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    JOIN pg_class t ON t.oid = a.attrelid
    WHERE t.relnamespace = 'public'::regnamespace AND a.atttypid = 'entity_type'::regtype
      AND a.attgenerated = 's'
  LOOP
    restore_columns := array_append(restore_columns, format(
      'ALTER TABLE %s ADD COLUMN %I entity_type GENERATED ALWAYS AS (%s) STORED %s',
      item.tbl, item.attname, item.expression, CASE WHEN item.attnotnull THEN 'NOT NULL' ELSE '' END));
    EXECUTE format('ALTER TABLE %s DROP COLUMN %I', item.tbl, item.attname);
  END LOOP;
  ALTER TYPE entity_type RENAME TO old_entity_type;
  CREATE TYPE entity_type AS ENUM ('actor', 'contact', 'contact_interaction', 'project', 'task',
    'company', 'calendar', 'calendar_event', 'table', 'table_row', 'file', 'file_folder', 'channel');
  FOR item IN
    SELECT a.attrelid::regclass AS tbl, a.attname FROM pg_attribute a
    JOIN pg_class t ON t.oid = a.attrelid
    WHERE t.relnamespace = 'public'::regnamespace AND t.relkind = 'r'
      AND a.atttypid = 'old_entity_type'::regtype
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
