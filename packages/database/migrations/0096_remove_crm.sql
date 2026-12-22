-- Stop old writers for the rollout. Keep the preflight valid through commit.
LOCK TABLE entities, entity_activity, crm_deals, object_variant_catalogs, object_extension_schemas,
  table_columns, object_extension_fields, agent_subscriptions, agent_object_bindings,
  agent_requests, idempotent_requests, organization_apps, user_agents IN SHARE MODE;--> statement-breakpoint

DO $$
DECLARE
  retired_fields constant text[] := ARRAY['company', 'contacts', 'primaryContact', 'stage',
    'amount', 'currency', 'expectedCloseDate', 'outcome', 'lostReason', 'owner'];
BEGIN
  IF EXISTS (SELECT 1 FROM entities WHERE entity_type = 'deal')
    OR EXISTS (SELECT 1 FROM crm_deals)
    OR EXISTS (SELECT 1 FROM entity_activity WHERE entity_type = 'deal')
    OR EXISTS (SELECT 1 FROM object_variant_catalogs WHERE object_key = 'deal')
    OR EXISTS (SELECT 1 FROM object_extension_schemas WHERE object_key = 'deal') THEN
    RAISE EXCEPTION 'Cannot remove CRM: deal records, activity or customizations exist';
  END IF;

  IF EXISTS (
    SELECT 1 FROM (
      SELECT definition FROM table_columns
      UNION ALL SELECT definition FROM object_extension_fields
    ) fields WHERE definition->'types' ? 'deal' OR definition #> '{reference,target,types}' ? 'deal'
  ) THEN
    RAISE EXCEPTION 'Cannot remove CRM: record fields reference deals';
  END IF;

  IF EXISTS (SELECT 1 FROM agent_subscriptions
      WHERE entity_types ? 'deal' OR changed_fields ?| retired_fields)
    OR EXISTS (SELECT 1 FROM agent_object_bindings WHERE definition_id = 'deal')
    OR EXISTS (SELECT 1 FROM agent_requests WHERE kind = 'proposal' AND (
      proposed_action->>'tool' ~ '(^|_)crm(_|$)'
      OR proposed_action #> '{input,recordTypes}' ? 'deal'
      OR proposed_action #> '{input,changedFields}' ?| retired_fields
      OR proposed_action #>> '{input,objectKey}' = 'deal'
      OR proposed_action #>> '{input,definitionId}' = 'deal'
      OR proposed_action #>> '{input,entityType}' = 'deal'
      OR outcome #>> '{receipt,entityType}' = 'deal'
    )) THEN
    RAISE EXCEPTION 'Cannot remove CRM: agent subscriptions, bindings or proposals depend on it';
  END IF;

  -- crm_from_message and crm_follow_up can identify retained contacts, companies and tasks.
  IF EXISTS (SELECT 1 FROM idempotent_requests
      WHERE operation = 'deal_transition' OR operation ~ '(^|_)crm(_|$)') THEN
    RAISE EXCEPTION 'Cannot remove CRM: retry receipts exist';
  END IF;
END $$;--> statement-breakpoint

DELETE FROM organization_apps WHERE app_id = 'crm';--> statement-breakpoint
UPDATE user_agents SET disabled_apps = disabled_apps - 'crm' WHERE disabled_apps ? 'crm';--> statement-breakpoint
DROP TABLE crm_deal_contacts, crm_deals, crm_stages, crm_settings;--> statement-breakpoint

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
