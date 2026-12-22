DELETE FROM organization_apps WHERE app_id = 'crm';--> statement-breakpoint
UPDATE user_agents SET disabled_apps = disabled_apps - 'crm' WHERE disabled_apps ? 'crm';--> statement-breakpoint

CREATE FUNCTION pg_temp.retired_fields() RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT ARRAY['company', 'contacts', 'primaryContact', 'stage', 'amount', 'currency',
    'expectedCloseDate', 'outcome', 'lostReason', 'owner']
$$;--> statement-breakpoint

-- Empty changed_fields means all fields. Drop content instead of broadening a filtered watch.
CREATE TEMP TABLE narrowed_watches ON COMMIT DROP AS
SELECT id, entity_types - 'deal' AS types, changed_fields - pg_temp.retired_fields() AS fields,
  CASE WHEN changed_fields <> '[]' AND changed_fields - pg_temp.retired_fields() = '[]'
    THEN groups - 'content' ELSE groups END AS events
FROM agent_subscriptions
WHERE entity_types ? 'deal' OR changed_fields ?| pg_temp.retired_fields();--> statement-breakpoint
CREATE TEMP TABLE retiring_subscriptions ON COMMIT DROP AS
SELECT s.id FROM agent_subscriptions s
LEFT JOIN narrowed_watches n ON s.id = n.id
WHERE (s.scope = 'type' AND n.types = '[]') OR n.events = '[]'
   OR EXISTS (SELECT 1 FROM entities e WHERE e.entity_type = 'deal' AND e.entity_id = s.scope_entity_id)
   OR EXISTS (SELECT 1 FROM messaging_conversations c JOIN entities e ON e.entity_id = c.subject_entity_id
     WHERE e.entity_type = 'deal' AND c.id IN (s.scope_conversation_id, s.destination_conversation_id))
   OR EXISTS (SELECT 1 FROM agent_object_bindings b
     WHERE b.subscription_id = s.id AND b.definition_id = 'deal');--> statement-breakpoint
DELETE FROM agent_subscriptions WHERE id IN (SELECT id FROM retiring_subscriptions);--> statement-breakpoint
UPDATE agent_subscriptions s SET entity_types = n.types, changed_fields = n.fields, groups = n.events
FROM narrowed_watches n WHERE s.id = n.id;--> statement-breakpoint

-- Retire pending approvals, including shared tools that target a deal by ID.
-- Keep decided calls as history, with a non-navigable receipt for executed deals.
UPDATE agent_requests r SET status = 'expired'
WHERE kind = 'proposal' AND status = 'pending' AND (
  proposed_action->>'tool' ~ '(^|_)crm(_|$)'
  OR (proposed_action->>'tool' IN ('subscribe', 'update_subscription') AND (
    proposed_action #> '{input,recordTypes}' ? 'deal'
    OR proposed_action #> '{input,changedFields}' ?| pg_temp.retired_fields()
    OR proposed_action #>> '{input,subscriptionId}' IN (SELECT id::text FROM retiring_subscriptions)))
  OR proposed_action #>> '{input,objectKey}' = 'deal'
  OR proposed_action #>> '{input,definitionId}' = 'deal'
  OR proposed_action #>> '{input,entityType}' = 'deal'
  OR EXISTS (SELECT 1 FROM entities e
    WHERE e.organization_id = r.organization_id AND e.entity_type = 'deal'
      AND e.entity_id::text IN (SELECT jsonb_array_elements_text(
        jsonb_path_query_array(r.proposed_action, '$.input.** ? (@.type() == "string")'))))
);--> statement-breakpoint
DROP FUNCTION pg_temp.retired_fields();--> statement-breakpoint
UPDATE agent_requests SET outcome = jsonb_set(outcome, '{receipt}',
  jsonb_build_object('kind', 'done', 'tool', proposed_action->>'tool'))
WHERE kind = 'proposal' AND outcome #>> '{receipt,entityType}' = 'deal';--> statement-breakpoint

-- A delivery can combine activity from several records. Keep events for surviving records.
WITH events AS (
  SELECT w.id, jsonb_agg(ref.id ORDER BY ref.pos) FILTER (WHERE a.id IS NULL) AS kept
  FROM agent_work_items w
  CROSS JOIN LATERAL jsonb_array_elements_text(w.source_ref->'activityIds')
    WITH ORDINALITY AS ref(id, pos)
  LEFT JOIN entity_activity a ON a.id = ref.id::uuid AND a.entity_type = 'deal'
  WHERE w.source = 'subscription_event' AND w.status IN ('pending', 'confirmed_unconsumed')
  GROUP BY w.id HAVING count(a.id) > 0
)
UPDATE agent_work_items w SET source_ref = jsonb_set(w.source_ref, '{activityIds}', coalesce(events.kept, '[]')),
  status = CASE WHEN events.kept IS NULL AND w.source_ref->'messageIds' = '[]' THEN 'dropped' ELSE w.status END
FROM events WHERE w.id = events.id AND w.status IN ('pending', 'confirmed_unconsumed');--> statement-breakpoint
UPDATE agent_work_items w SET status = 'dropped', reason = 'target_deleted'
WHERE status IN ('pending', 'confirmed_unconsumed') AND (
  (source = 'record_event' AND EXISTS (SELECT 1 FROM entities e WHERE e.organization_id = w.organization_id
    AND e.entity_type = 'deal' AND e.entity_id::text = w.source_ref->>'entityId'))
  OR (source = 'subscription_event' AND (source_ref->>'subscriptionId')::uuid IN (SELECT id FROM retiring_subscriptions))
);--> statement-breakpoint
-- Both APIs could have claimed the same request. Keep the Contacts receipt when it
-- already exists, even if it returned another entity. Never replace a served result.
UPDATE idempotent_requests r SET operation = names.current_name
FROM (VALUES ('crm_from_message', 'contact_from_message'), ('crm_follow_up', 'contact_follow_up'))
  AS names(old_name, current_name), entities e
WHERE r.operation = names.old_name AND e.entity_id = r.entity_id
  AND ((r.operation = 'crm_from_message' AND e.entity_type IN ('contact', 'company'))
    OR (r.operation = 'crm_follow_up' AND e.entity_type = 'task'))
  AND NOT EXISTS (SELECT 1 FROM idempotent_requests current_request
    WHERE current_request.organization_id = r.organization_id
      AND current_request.actor_entity_id = r.actor_entity_id
      AND current_request.operation = names.current_name
      AND current_request.request_id = r.request_id);--> statement-breakpoint
DELETE FROM idempotent_requests r
WHERE operation = 'deal_transition' OR operation ~ '(^|_)crm(_|$)'
   OR EXISTS (SELECT 1 FROM entities e WHERE e.entity_id = r.entity_id AND e.entity_type = 'deal');--> statement-breakpoint

-- Keep shared history, including tasks created from a deal or its discussion.
UPDATE entity_activity a SET related_entity_id = NULL
FROM entities e WHERE e.entity_id = a.related_entity_id AND e.entity_type = 'deal';--> statement-breakpoint
UPDATE entity_activity a SET conversation_id = NULL, message_id = NULL
FROM messaging_conversations c JOIN entities e ON e.entity_id = c.subject_entity_id
WHERE c.id = a.conversation_id AND e.entity_type = 'deal';--> statement-breakpoint
UPDATE meeting_calls m SET conversation_id = NULL, message_id = NULL, thread_id = NULL, scope_thread_id = NULL
FROM messaging_conversations c JOIN entities e ON e.entity_id = c.subject_entity_id
WHERE c.id = m.conversation_id AND e.entity_type = 'deal';--> statement-breakpoint

DELETE FROM object_variant_catalogs WHERE object_key = 'deal';--> statement-breakpoint
DELETE FROM object_extension_schemas WHERE object_key = 'deal';--> statement-breakpoint
-- Cascades remove deal-owned discussions, grants, notifications, links and reference cells.
DELETE FROM entities WHERE entity_type = 'deal';--> statement-breakpoint
DROP TABLE crm_deal_contacts, crm_deals, crm_stages, crm_settings;--> statement-breakpoint

-- Record fields require at least one target type. Keep the ID and name of an empty
-- deal-only field as text so existing layouts and views still address the same field.
CREATE FUNCTION pg_temp.retire_deal_target(def jsonb) RETURNS jsonb LANGUAGE sql AS $$
  SELECT CASE
    WHEN (def->'types') - 'deal' = '[]'::jsonb THEN
      (def - 'types' - 'multiple' - 'reference') || '{"type":"text"}'::jsonb
    WHEN def #> '{reference,target,types}' IS NOT NULL THEN
      jsonb_set(jsonb_set(def, '{types}', (def->'types') - 'deal'),
        '{reference,target,types}', (def #> '{reference,target,types}') - 'deal')
    ELSE jsonb_set(def, '{types}', (def->'types') - 'deal')
  END
$$;--> statement-breakpoint
UPDATE table_columns SET definition = pg_temp.retire_deal_target(definition)
WHERE definition->>'type' = 'record' AND definition->'types' ? 'deal';--> statement-breakpoint
UPDATE object_extension_fields SET definition = pg_temp.retire_deal_target(definition)
WHERE definition->>'type' = 'record' AND definition->'types' ? 'deal';--> statement-breakpoint
DROP FUNCTION pg_temp.retire_deal_target(jsonb);--> statement-breakpoint

ALTER TABLE object_variant_catalogs DROP CONSTRAINT object_variant_catalogs_scope_check,
  DROP CONSTRAINT obj_variant_catalogs_scope_fk, DROP COLUMN scope_entity_id;--> statement-breakpoint
ALTER TABLE object_variant_records DROP CONSTRAINT obj_variant_records_scope_fk,
  DROP COLUMN access_entity_id;--> statement-breakpoint
DROP INDEX entities_library_idx, entities_task_updated_idx;--> statement-breakpoint

-- PostgreSQL cannot drop a single enum label. Capture the exact composite keys and
-- generated expressions before replacing the type. Revalidate every key in this transaction.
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
    -- Run the identity cascade before the same child's container check on deletion.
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
    'company', 'calendar', 'calendar_event', 'table', 'table_row', 'interface', 'file', 'file_folder', 'channel');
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
ALTER TABLE object_variant_catalogs ADD CONSTRAINT obj_variant_catalogs_scope_fk
  FOREIGN KEY (organization_id, scope_id, scope_entity_type)
  REFERENCES entities (organization_id, entity_id, entity_type) ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE object_variant_records ADD CONSTRAINT obj_variant_records_scope_fk
  FOREIGN KEY (organization_id, entity_id, scope_id)
  REFERENCES entities (organization_id, entity_id, access_entity_id);--> statement-breakpoint
CREATE INDEX object_variant_catalogs_scope_idx ON object_variant_catalogs (organization_id, scope_id);--> statement-breakpoint
ALTER TABLE object_variant_catalogs ADD CONSTRAINT object_variant_catalogs_scope_check
  CHECK (scope_entity_type IS NOT NULL AND scope_id <> '00000000-0000-0000-0000-000000000000'::uuid);
