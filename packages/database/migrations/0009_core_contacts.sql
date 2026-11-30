ALTER TABLE "contacts" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
-- Contacts are core records: their archive state moves from the CRM table into contacts.
UPDATE "contacts" SET "archived_at" = "profiles"."archived_at"
FROM "crm_contact_profiles" AS "profiles"
WHERE "profiles"."organization_id" = "contacts"."organization_id"
  AND "profiles"."contact_entity_id" = "contacts"."entity_id"
  AND "profiles"."archived_at" IS NOT NULL;--> statement-breakpoint
DROP TABLE "crm_contact_profiles" CASCADE;--> statement-breakpoint
-- Contact and interaction tools lost their crm_ prefix. Stored calls keep working under the new
-- names: receipts replay, pending proposals still run when the owner approves them, and
-- interfaces call the new names.
CREATE TEMPORARY TABLE "renamed_tools" ("old_name" text PRIMARY KEY, "new_name" text NOT NULL);--> statement-breakpoint
INSERT INTO "renamed_tools" VALUES
  ('create_crm_contact', 'create_contact'),
  ('update_crm_contact', 'update_contact'),
  ('find_crm_contacts', 'find_contacts'),
  ('change_crm_contact_detail', 'change_contact_detail'),
  ('list_crm_interactions', 'list_interactions'),
  ('search_crm_interactions', 'search_interactions'),
  ('get_crm_interaction', 'get_interaction'),
  ('create_crm_interaction', 'create_interaction'),
  ('update_crm_interaction', 'update_interaction'),
  ('publish_crm_interaction', 'publish_interaction'),
  ('delete_crm_interaction', 'delete_interaction');--> statement-breakpoint
UPDATE "agent_tool_requests" SET "tool" = "renamed_tools"."new_name"
FROM "renamed_tools" WHERE "agent_tool_requests"."tool" = "renamed_tools"."old_name";--> statement-breakpoint
UPDATE "agent_requests"
SET "proposed_action" = jsonb_set("proposed_action", '{tool}', to_jsonb("renamed_tools"."new_name"))
FROM "renamed_tools"
WHERE "agent_requests"."proposed_action" ->> 'tool' = "renamed_tools"."old_name";--> statement-breakpoint
-- The action hash is SHA-256 of canonical JSON with sorted keys and no whitespace. A deletion's
-- input holds only entityId, so its canonical text is fixed and the hash can be computed here.
UPDATE "agent_requests"
SET "action_hash" = encode(sha256(convert_to(
  '{"input":{"entityId":"' || ("proposed_action" -> 'input' ->> 'entityId') || '"},"tool":"delete_interaction"}',
  'UTF8')), 'hex')
WHERE "proposed_action" ->> 'tool' = 'delete_interaction'
  AND "proposed_action" -> 'input' = jsonb_build_object('entityId', "proposed_action" -> 'input' ->> 'entityId');--> statement-breakpoint
-- A published interface version never changes, so viewers can cache it by number. An interface
-- whose current version calls a renamed tool gets a new version with the new names.
DO $$
DECLARE
  current_row record;
  renamed record;
  body text;
BEGIN
  FOR current_row IN
    SELECT "versions".*
    FROM "interface_versions" AS "versions"
    JOIN "interfaces" ON "interfaces"."organization_id" = "versions"."organization_id"
      AND "interfaces"."entity_id" = "versions"."interface_entity_id"
      AND "interfaces"."current_version" = "versions"."version"
  LOOP
    body := current_row."definition"::text;
    FOR renamed IN SELECT "old_name", "new_name" FROM "renamed_tools" LOOP
      body := regexp_replace(body, '\m' || renamed."old_name" || '\M', renamed."new_name", 'g');
    END LOOP;
    IF body <> current_row."definition"::text THEN
      INSERT INTO "interface_versions"
        ("organization_id", "interface_entity_id", "version", "definition", "actor_entity_id")
      VALUES (current_row."organization_id", current_row."interface_entity_id",
        current_row."version" + 1, body::jsonb, current_row."actor_entity_id");
      UPDATE "interfaces" SET "current_version" = current_row."version" + 1
      WHERE "organization_id" = current_row."organization_id"
        AND "entity_id" = current_row."interface_entity_id";
    END IF;
  END LOOP;
END $$;--> statement-breakpoint
DROP TABLE "renamed_tools";
