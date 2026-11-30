-- Step: 0011_lowercase_contact_emails
-- Email identifiers are matched by their normalized value, which now lowercases the whole address.
-- Lowercasing can make two emails of one contact equal, so the copies go first: a contact keeps
-- its primary email, else its oldest one.
DELETE FROM "contact_identifiers" AS "duplicate"
USING (
  SELECT "id", row_number() OVER (
    PARTITION BY "organization_id", "contact_entity_id",
      coalesce(lower("normalized_value"), "value"), coalesce("extension", '')
    ORDER BY "is_primary" DESC, "created_at", "id"
  ) AS "rank"
  FROM "contact_identifiers"
  WHERE "type" = 'email'
) AS "ranked"
WHERE "duplicate"."id" = "ranked"."id" AND "ranked"."rank" > 1;--> statement-breakpoint
UPDATE "contact_identifiers"
SET "normalized_value" = lower("normalized_value")
WHERE "type" = 'email' AND "normalized_value" <> lower("normalized_value");

--> statement-breakpoint
-- Step: 0012_entity_header
ALTER TABLE "contacts" DROP CONSTRAINT "contacts_name_check";--> statement-breakpoint
ALTER TABLE "projects" DROP CONSTRAINT "projects_name_check";--> statement-breakpoint
ALTER TABLE "projects" DROP CONSTRAINT "projects_archive_check";--> statement-breakpoint
ALTER TABLE "tasks" DROP CONSTRAINT "tasks_title_check";--> statement-breakpoint
ALTER TABLE "crm_accounts" DROP CONSTRAINT "crm_account_name";--> statement-breakpoint
ALTER TABLE "calendars" DROP CONSTRAINT "calendars_name_check";--> statement-breakpoint
ALTER TABLE "data_tables" DROP CONSTRAINT "data_tables_name_check";--> statement-breakpoint
ALTER TABLE "interfaces" DROP CONSTRAINT "interfaces_name_check";--> statement-breakpoint
ALTER TABLE "projects" DROP CONSTRAINT "projects_organization_id_archived_by_actor_entity_id_actors_organization_id_entity_id_fk";
--> statement-breakpoint
ALTER TABLE "tasks" DROP CONSTRAINT "tasks_organization_id_assignee_actor_entity_id_actors_organization_id_entity_id_fk";
--> statement-breakpoint
ALTER TABLE "crm_accounts" DROP CONSTRAINT "crm_accounts_organization_id_owner_actor_entity_id_actors_organization_id_entity_id_fk";
--> statement-breakpoint
ALTER TABLE "crm_deals" DROP CONSTRAINT "crm_deals_organization_id_owner_actor_entity_id_actors_organization_id_entity_id_fk";
--> statement-breakpoint
DROP INDEX "projects_name_trgm_idx";--> statement-breakpoint
DROP INDEX "tasks_title_trgm_idx";--> statement-breakpoint
DROP INDEX "projects_search_idx";--> statement-breakpoint
DROP INDEX "tasks_search_idx";--> statement-breakpoint
ALTER TABLE "entities" ADD COLUMN "title" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "entities" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "entities" ADD COLUMN "archived_by_actor_entity_id" uuid;--> statement-breakpoint
ALTER TABLE "entities" ADD COLUMN "created_by_actor_entity_id" uuid;--> statement-breakpoint
ALTER TABLE "entities" ADD COLUMN "origin_turn_id" uuid;--> statement-breakpoint
ALTER TABLE "entities" ADD COLUMN "responsible_actor_entity_id" uuid;--> statement-breakpoint
ALTER TABLE "entities" ADD CONSTRAINT "entities_archived_by_fk" FOREIGN KEY ("organization_id","archived_by_actor_entity_id") REFERENCES "public"."actors"("organization_id","entity_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entities" ADD CONSTRAINT "entities_created_by_fk" FOREIGN KEY ("organization_id","created_by_actor_entity_id") REFERENCES "public"."actors"("organization_id","entity_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entities" ADD CONSTRAINT "entities_responsible_fk" FOREIGN KEY ("organization_id","responsible_actor_entity_id") REFERENCES "public"."actors"("organization_id","entity_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "entities_title_trgm_idx" ON "entities" USING gin (lower("title") gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "entities_responsible_idx" ON "entities" USING btree ("organization_id","responsible_actor_entity_id") WHERE "entities"."responsible_actor_entity_id" IS NOT NULL AND "entities"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "projects_search_idx" ON "projects" USING gin (to_tsvector('simple', regexp_replace("description", '[!-/:-@[-`{-~]', ' ', 'g')));--> statement-breakpoint
CREATE INDEX "tasks_search_idx" ON "tasks" USING gin (to_tsvector('simple', regexp_replace("description", '[!-/:-@[-`{-~]', ' ', 'g')));--> statement-breakpoint
UPDATE "entities" e SET "title" = left(h."title", 500)
FROM (
  SELECT "organization_id", "entity_id", "title" FROM "tasks"
  UNION ALL SELECT "organization_id", "entity_id", "name" FROM "projects"
  UNION ALL SELECT "organization_id", "entity_id", "display_name" FROM "contacts"
  UNION ALL SELECT "organization_id", "entity_id", "name" FROM "crm_accounts"
  UNION ALL SELECT "organization_id", "entity_id", "title" FROM "crm_deals"
  UNION ALL SELECT "organization_id", "entity_id", "name" FROM "data_tables"
  UNION ALL SELECT "organization_id", "entity_id", "name" FROM "interfaces"
  UNION ALL SELECT "organization_id", "entity_id", "name" FROM "calendars"
  UNION ALL SELECT "organization_id", "entity_id", "title" FROM "calendar_events"
  UNION ALL SELECT "organization_id", "entity_id",
    left(btrim(split_part(btrim("summary", E' \t\r\n'), E'\n', 1), E' \t\r'), 200)
  FROM "contact_interactions"
) h
WHERE e."organization_id" = h."organization_id" AND e."entity_id" = h."entity_id";--> statement-breakpoint
UPDATE "entities" e
SET "archived_at" = p."archived_at", "archived_by_actor_entity_id" = p."archived_by_actor_entity_id"
FROM "projects" p
WHERE e."organization_id" = p."organization_id" AND e."entity_id" = p."entity_id"
  AND p."archived_at" IS NOT NULL;--> statement-breakpoint
UPDATE "entities" e
SET "archived_at" = r."archived_at",
  "archived_by_actor_entity_id" = coalesce(
    (
      SELECT a."actor_entity_id" FROM "record_activity_events" a
      WHERE a."organization_id" = r."organization_id" AND a."entity_id" = r."entity_id"
        AND a."action" = 'archived'
      ORDER BY a."created_at" DESC, a."id" DESC
      LIMIT 1
    ),
    r."owner_actor_entity_id"
  )
FROM (
  SELECT "organization_id", "entity_id", "archived_at", NULL::uuid AS "owner_actor_entity_id"
  FROM "contacts" WHERE "archived_at" IS NOT NULL
  UNION ALL SELECT "organization_id", "entity_id", "archived_at", "owner_actor_entity_id"
  FROM "crm_accounts" WHERE "archived_at" IS NOT NULL
  UNION ALL SELECT "organization_id", "entity_id", "archived_at", "owner_actor_entity_id"
  FROM "crm_deals" WHERE "archived_at" IS NOT NULL
) r
WHERE e."organization_id" = r."organization_id" AND e."entity_id" = r."entity_id";--> statement-breakpoint
UPDATE "entities" e SET "responsible_actor_entity_id" = h."actor_entity_id"
FROM (
  SELECT "organization_id", "entity_id", "assignee_actor_entity_id" AS "actor_entity_id" FROM "tasks"
  WHERE "assignee_actor_entity_id" IS NOT NULL
  UNION ALL SELECT "organization_id", "entity_id", "owner_actor_entity_id" FROM "crm_accounts"
  UNION ALL SELECT "organization_id", "entity_id", "owner_actor_entity_id" FROM "crm_deals"
) h
WHERE e."organization_id" = h."organization_id" AND e."entity_id" = h."entity_id";--> statement-breakpoint
UPDATE "entities" e SET "created_by_actor_entity_id" = h."actor_entity_id"
FROM (
  SELECT DISTINCT ON ("organization_id", "task_entity_id")
    "organization_id", "task_entity_id" AS "entity_id", "actor_entity_id"
  FROM "task_activity" ORDER BY "organization_id", "task_entity_id", "created_at", "id"
) h
WHERE e."organization_id" = h."organization_id" AND e."entity_id" = h."entity_id";--> statement-breakpoint
UPDATE "entities" e SET "created_by_actor_entity_id" = h."actor_entity_id"
FROM (
  SELECT DISTINCT ON ("organization_id", "entity_id")
    "organization_id", "entity_id", "actor_entity_id"
  FROM "record_activity_events" WHERE "action" = 'created'
  ORDER BY "organization_id", "entity_id", "created_at", "id"
) h
WHERE e."organization_id" = h."organization_id" AND e."entity_id" = h."entity_id";--> statement-breakpoint
UPDATE "entities" e SET "created_by_actor_entity_id" = h."actor_entity_id"
FROM (
  SELECT DISTINCT ON ("organization_id", "table_entity_id")
    "organization_id", "table_entity_id" AS "entity_id", "actor_entity_id"
  FROM "table_activity" WHERE "action" = 'create_table'
  ORDER BY "organization_id", "table_entity_id", "created_at", "id"
) h
WHERE e."organization_id" = h."organization_id" AND e."entity_id" = h."entity_id";--> statement-breakpoint
UPDATE "entities" e SET "created_by_actor_entity_id" = h."actor_entity_id"
FROM (
  SELECT "organization_id", "interface_entity_id" AS "entity_id", "actor_entity_id"
  FROM "interface_versions" WHERE "version" = 1
  UNION ALL SELECT "organization_id", "entity_id", "created_by_actor_entity_id"
  FROM "contact_interactions"
  UNION ALL SELECT "organization_id", "entity_id", "owner_actor_entity_id" FROM "calendars"
  UNION ALL SELECT ev."organization_id", ev."entity_id", c."owner_actor_entity_id"
  FROM "calendar_events" ev
  JOIN "calendars" c
    ON c."organization_id" = ev."organization_id" AND c."entity_id" = ev."calendar_entity_id"
) h
WHERE e."organization_id" = h."organization_id" AND e."entity_id" = h."entity_id";--> statement-breakpoint
UPDATE "entities" e SET "created_by_actor_entity_id" = (
  SELECT min(g."actor_entity_id"::text)::uuid FROM "entity_grants" g
  WHERE g."organization_id" = e."organization_id" AND g."entity_id" = e."access_entity_id"
    AND g."level" = 'owner'
)
WHERE e."created_by_actor_entity_id" IS NULL AND e."entity_type" <> 'actor';--> statement-breakpoint
ALTER TABLE "contacts" DROP COLUMN "display_name";--> statement-breakpoint
ALTER TABLE "contacts" DROP COLUMN "archived_at";--> statement-breakpoint
ALTER TABLE "projects" DROP COLUMN "name";--> statement-breakpoint
ALTER TABLE "projects" DROP COLUMN "archived_at";--> statement-breakpoint
ALTER TABLE "projects" DROP COLUMN "archived_by_actor_entity_id";--> statement-breakpoint
ALTER TABLE "tasks" DROP COLUMN "title";--> statement-breakpoint
ALTER TABLE "tasks" DROP COLUMN "assignee_actor_entity_id";--> statement-breakpoint
ALTER TABLE "crm_accounts" DROP COLUMN "name";--> statement-breakpoint
ALTER TABLE "crm_accounts" DROP COLUMN "owner_actor_entity_id";--> statement-breakpoint
ALTER TABLE "crm_accounts" DROP COLUMN "archived_at";--> statement-breakpoint
ALTER TABLE "crm_deals" DROP COLUMN "title";--> statement-breakpoint
ALTER TABLE "crm_deals" DROP COLUMN "owner_actor_entity_id";--> statement-breakpoint
ALTER TABLE "crm_deals" DROP COLUMN "archived_at";--> statement-breakpoint
ALTER TABLE "calendar_events" DROP COLUMN "title";--> statement-breakpoint
ALTER TABLE "calendars" DROP COLUMN "name";--> statement-breakpoint
ALTER TABLE "data_tables" DROP COLUMN "name";--> statement-breakpoint
ALTER TABLE "interfaces" DROP COLUMN "name";--> statement-breakpoint
ALTER TABLE "entities" ADD CONSTRAINT "entities_title_check" CHECK (length("entities"."title") <= 500);--> statement-breakpoint
ALTER TABLE "entities" ADD CONSTRAINT "entities_archive_check" CHECK ("entities"."archived_by_actor_entity_id" IS NULL OR "entities"."archived_at" IS NOT NULL);
--> statement-breakpoint
-- Step: 0013_entity_activity
CREATE TABLE "entity_activity" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"entity_type" "entity_type" NOT NULL,
	"actor_entity_id" uuid NOT NULL,
	"action" text NOT NULL,
	"changed_fields" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"related_entity_id" uuid,
	"conversation_id" uuid,
	"message_id" uuid,
	"request_id" uuid,
	"changes" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "entity_activity" ADD CONSTRAINT "entity_activity_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity_activity" ADD CONSTRAINT "entity_activity_entity_fk" FOREIGN KEY ("organization_id","entity_id","entity_type") REFERENCES "public"."entities"("organization_id","entity_id","entity_type") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity_activity" ADD CONSTRAINT "entity_activity_actor_fk" FOREIGN KEY ("organization_id","actor_entity_id") REFERENCES "public"."actors"("organization_id","entity_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity_activity" ADD CONSTRAINT "entity_activity_related_fk" FOREIGN KEY ("organization_id","related_entity_id") REFERENCES "public"."entities"("organization_id","entity_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity_activity" ADD CONSTRAINT "entity_activity_message_fk" FOREIGN KEY ("conversation_id","message_id") REFERENCES "public"."messaging_messages"("conversation_id","id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "entity_activity_page_idx" ON "entity_activity" USING btree ("organization_id","entity_id","created_at","id");--> statement-breakpoint
CREATE INDEX "entity_activity_request_idx" ON "entity_activity" USING btree ("organization_id","entity_id","request_id") WHERE "entity_activity"."request_id" IS NOT NULL;--> statement-breakpoint
-- Copy the three activity tables into one, keeping each event's ID: assignment notifications name
-- their task event by ID in event_key. Record events copy as they are.
INSERT INTO "entity_activity" ("id", "organization_id", "entity_id", "entity_type", "actor_entity_id",
  "action", "changed_fields", "related_entity_id", "created_at")
SELECT "id", "organization_id", "entity_id", "entity_type", "actor_entity_id", "action",
  "changed_fields", "related_entity_id", "created_at"
FROM "record_activity_events";--> statement-breakpoint
-- Task events stored English text. Each text the app wrote becomes its typed action; a link names
-- the task's relation in changed_fields. The source message keeps its conversation.
INSERT INTO "entity_activity" ("id", "organization_id", "entity_id", "entity_type", "actor_entity_id",
  "action", "changed_fields", "conversation_id", "message_id", "created_at")
SELECT a."id", a."organization_id", a."task_entity_id", 'task', a."actor_entity_id",
  CASE
    WHEN a."action" = 'Task created' THEN 'created'
    WHEN a."action" = 'Status changed' THEN 'status_changed'
    WHEN a."action" = 'Assignee changed' THEN 'assignee_changed'
    WHEN a."action" = 'Title changed' THEN 'title_changed'
    WHEN a."action" = 'Description changed' THEN 'description_changed'
    WHEN a."action" = 'Priority changed' THEN 'priority_changed'
    WHEN a."action" = 'Due date changed' THEN 'due_date_changed'
    WHEN a."action" = 'Parent changed' THEN 'parent_changed'
    WHEN a."action" = 'Project changed' THEN 'project_changed'
    WHEN a."action" = 'Discussion linked' THEN 'discussion_linked'
    WHEN a."action" = 'Discussion unlinked' THEN 'discussion_unlinked'
    WHEN a."action" = 'Created from a discussion' THEN 'created_from_message'
    WHEN a."action" LIKE 'Link added: %' THEN 'link_added'
    WHEN a."action" LIKE 'Link removed: %' THEN 'link_removed'
    ELSE 'updated'
  END,
  CASE
    WHEN a."action" NOT LIKE 'Link added: %' AND a."action" NOT LIKE 'Link removed: %' THEN '[]'::jsonb
    WHEN split_part(a."action", ': ', 2) = 'Blocks' THEN '["blocks"]'::jsonb
    WHEN split_part(a."action", ': ', 2) = 'Is blocked by' THEN '["blocked_by"]'::jsonb
    WHEN split_part(a."action", ': ', 2) = 'Duplicates' THEN '["duplicates"]'::jsonb
    WHEN split_part(a."action", ': ', 2) = 'Is duplicated by' THEN '["duplicated_by"]'::jsonb
    WHEN split_part(a."action", ': ', 2) = 'Relates to' THEN '["related_to"]'::jsonb
    ELSE '[]'::jsonb
  END,
  m."conversation_id", m."id", a."created_at"
FROM "task_activity" a
LEFT JOIN "messaging_messages" m ON m."id" = a."source_message_id";--> statement-breakpoint
-- Table events are on the table; the changed row is the related record.
INSERT INTO "entity_activity" ("id", "organization_id", "entity_id", "entity_type", "actor_entity_id",
  "action", "related_entity_id", "request_id", "changes", "created_at")
SELECT "id", "organization_id", "table_entity_id", 'table', "actor_entity_id",
  CASE "action"
    WHEN 'create_table' THEN 'created'
    WHEN 'update_table' THEN 'updated'
    WHEN 'share_table' THEN
      CASE WHEN "changes" -> 'after' ->> 'level' IS NULL THEN 'unshared' ELSE 'shared' END
    WHEN 'create_row' THEN 'row_created'
    WHEN 'update_row' THEN 'row_updated'
    WHEN 'delete_row' THEN 'row_deleted'
    ELSE 'updated'
  END,
  "row_entity_id", "request_id", "changes", "created_at"
FROM "table_activity";
--> statement-breakpoint
-- Step: 0014_drop_domain_activity
DROP TABLE "record_activity_events" CASCADE;--> statement-breakpoint
DROP TABLE "table_activity" CASCADE;--> statement-breakpoint
DROP TABLE "task_activity" CASCADE;
--> statement-breakpoint
-- Step: 0015_created_from_links
-- The index and check compare the column with enum values, so they are rebuilt for text. A text
-- column lets the backfill below use 'created_from' in this migration's transaction, which a new
-- enum value would not allow.
DROP INDEX "entity_links_directed_pair_unique";--> statement-breakpoint
ALTER TABLE "entity_links" DROP CONSTRAINT "entity_links_related_order";--> statement-breakpoint
ALTER TABLE "entity_links" ALTER COLUMN "relation_type" SET DATA TYPE text;--> statement-breakpoint
DROP TYPE "public"."relation_type";--> statement-breakpoint
CREATE UNIQUE INDEX "entity_links_directed_pair_unique" ON "entity_links" USING btree ("organization_id","relation_type",least("source_entity_id", "target_entity_id"),greatest("source_entity_id", "target_entity_id")) WHERE "entity_links"."relation_type" IN ('blocks', 'duplicates');--> statement-breakpoint
ALTER TABLE "entity_links" ADD CONSTRAINT "entity_links_related_order" CHECK ("entity_links"."relation_type"::text <> 'related_to' OR "entity_links"."source_entity_id" < "entity_links"."target_entity_id");--> statement-breakpoint
-- An interaction recorded from a meeting was related to each copy of its calendar event. It is
-- created from the event: the interaction is the source.
UPDATE "entity_links" l
SET "relation_type" = 'created_from', "source_entity_id" = i."entity_id",
  "target_entity_id" = ev."entity_id"
FROM "contact_interactions" i, "calendar_events" ev
WHERE l."relation_type" = 'related_to' AND i."origin" = 'calendar_event'
  AND i."organization_id" = l."organization_id" AND ev."organization_id" = l."organization_id"
  AND ((l."source_entity_id" = i."entity_id" AND l."target_entity_id" = ev."entity_id")
    OR (l."source_entity_id" = ev."entity_id" AND l."target_entity_id" = i."entity_id"));--> statement-breakpoint
-- A CRM follow-up task was related to its source record in the transaction that created the task,
-- so the link and the task share their creation time. The task is the source.
UPDATE "entity_links" l
SET "relation_type" = 'created_from', "source_entity_id" = r."entity_id",
  "target_entity_id" = CASE WHEN l."source_entity_id" = r."entity_id"
    THEN l."target_entity_id" ELSE l."source_entity_id" END
FROM "idempotent_requests" r
JOIN "entities" t ON t."organization_id" = r."organization_id" AND t."entity_id" = r."entity_id"
WHERE r."operation" = 'crm_follow_up' AND l."relation_type" = 'related_to'
  AND l."organization_id" = r."organization_id"
  AND r."entity_id" IN (l."source_entity_id", l."target_entity_id")
  AND l."created_at" = t."created_at";
--> statement-breakpoint
-- Step: 0016_table_primary_column
ALTER TABLE "data_tables" ADD COLUMN "primary_column_id" uuid;--> statement-breakpoint
ALTER TABLE "data_tables" ADD CONSTRAINT "data_tables_primary_column_fk" FOREIGN KEY ("organization_id","entity_id","primary_column_id") REFERENCES "public"."table_columns"("organization_id","table_entity_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
-- Step: 0017_backfill_row_titles
-- Each table's rows are titled by its first text column, by position, until someone picks another.
UPDATE "data_tables" t
SET "primary_column_id" = first_text."id"
FROM (
  SELECT DISTINCT ON ("organization_id", "table_entity_id")
    "organization_id", "table_entity_id", "id"
  FROM "table_columns"
  WHERE "definition" ->> 'type' = 'text'
  ORDER BY "organization_id", "table_entity_id", "position", "id"
) first_text
WHERE t."primary_column_id" IS NULL
  AND first_text."organization_id" = t."organization_id"
  AND first_text."table_entity_id" = t."entity_id";--> statement-breakpoint
-- A row's title is its trimmed primary cell, at most 500 characters.
UPDATE "entities" e
SET "title" = left(regexp_replace(r."values" ->> t."primary_column_id"::text, '^\s+|\s+$', '', 'g'), 500)
FROM "table_rows" r
JOIN "data_tables" t ON t."organization_id" = r."organization_id" AND t."entity_id" = r."table_entity_id"
WHERE e."organization_id" = r."organization_id" AND e."entity_id" = r."entity_id"
  AND t."primary_column_id" IS NOT NULL
  AND r."values" ? t."primary_column_id"::text
  AND e."title" IS DISTINCT FROM
    left(regexp_replace(r."values" ->> t."primary_column_id"::text, '^\s+|\s+$', '', 'g'), 500);

--> statement-breakpoint
-- Step: 0018_table_row_references
CREATE TABLE "table_row_references" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" text NOT NULL,
	"table_entity_id" uuid NOT NULL,
	"row_entity_id" uuid NOT NULL,
	"column_id" uuid NOT NULL,
	"referenced_entity_id" uuid NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "table_row_references_cell_entity_unique" UNIQUE("organization_id","row_entity_id","column_id","referenced_entity_id"),
	CONSTRAINT "table_row_references_position_check" CHECK ("table_row_references"."position" >= 0)
);
--> statement-breakpoint
ALTER TABLE "table_row_references" ADD CONSTRAINT "table_row_references_organization_id_table_entity_id_row_entity_id_table_rows_organization_id_table_entity_id_entity_id_fk" FOREIGN KEY ("organization_id","table_entity_id","row_entity_id") REFERENCES "public"."table_rows"("organization_id","table_entity_id","entity_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "table_row_references" ADD CONSTRAINT "table_row_references_organization_id_table_entity_id_column_id_table_columns_organization_id_table_entity_id_id_fk" FOREIGN KEY ("organization_id","table_entity_id","column_id") REFERENCES "public"."table_columns"("organization_id","table_entity_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "table_row_references" ADD CONSTRAINT "table_row_references_organization_id_referenced_entity_id_entities_organization_id_entity_id_fk" FOREIGN KEY ("organization_id","referenced_entity_id") REFERENCES "public"."entities"("organization_id","entity_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "table_row_references_referenced_idx" ON "table_row_references" USING btree ("organization_id","referenced_entity_id");
--> statement-breakpoint
-- Step: 0019_entity_origin_turn_index
CREATE INDEX "entities_origin_turn_idx" ON "entities" USING btree ("origin_turn_id") WHERE "entities"."origin_turn_id" IS NOT NULL;
--> statement-breakpoint
-- Step: 0020_request_ledger_columns
ALTER TABLE "idempotent_requests" ADD COLUMN "result" jsonb;--> statement-breakpoint
ALTER TABLE "idempotent_requests" ADD COLUMN "turn_id" uuid;--> statement-breakpoint
ALTER TABLE "idempotent_requests" ADD COLUMN "attempt" integer;
--> statement-breakpoint
-- Step: 0021_request_ledger_backfill
-- Each domain now declares its request operations. The CRM create operations were named after
-- entity types; they take CRM names.
UPDATE "idempotent_requests" SET "operation" = 'crm_account' WHERE "operation" = 'account';--> statement-breakpoint
UPDATE "idempotent_requests" SET "operation" = 'crm_deal' WHERE "operation" = 'deal';--> statement-breakpoint
-- Agent tool calls move into the one request ledger under their tool name. A table or interface
-- tool also recorded its domain write under the same name and request ID: the tool call now owns
-- that row, so the row takes the call's fingerprint, result and turn and keeps the record it wrote.
-- Fingerprints are now the SHA-256 of canonical JSON, so a retry of a call made before this
-- migration fails with a conflict that asks for a new request ID.
INSERT INTO "idempotent_requests" ("organization_id", "actor_entity_id", "operation", "request_id",
  "fingerprint", "result", "turn_id", "attempt")
SELECT "organization_id", "actor_entity_id", "tool", "request_id", "fingerprint", "result",
  "turn_id", "attempt"
FROM "agent_tool_requests"
ON CONFLICT ("organization_id", "actor_entity_id", "operation", "request_id") DO UPDATE
SET "fingerprint" = EXCLUDED."fingerprint", "result" = EXCLUDED."result",
  "turn_id" = EXCLUDED."turn_id", "attempt" = EXCLUDED."attempt";

--> statement-breakpoint
-- Step: 0022_drop_agent_tool_requests
DROP TABLE "agent_tool_requests" CASCADE;
--> statement-breakpoint
-- Step: 0023_proposal_record_receipts
-- An approved proposal's receipt names a record with one kind for every record type:
-- { kind: "record", entityType, entityId, deleted? }. Receipts stored with a kind for each domain
-- (task, project, contact, crm) or for deletions take that shape. Message and done receipts stay.
UPDATE "agent_requests"
SET "outcome" = jsonb_set("outcome", '{receipt}',
  CASE "outcome"->'receipt'->>'kind'
    WHEN 'deleted' THEN jsonb_build_object('kind', 'record',
      'entityType', "outcome"->'receipt'->'entityType', 'entityId', "outcome"->'receipt'->'id',
      'deleted', true)
    WHEN 'crm' THEN jsonb_build_object('kind', 'record',
      'entityType', "outcome"->'receipt'->'entityType', 'entityId', "outcome"->'receipt'->'id')
    ELSE jsonb_build_object('kind', 'record',
      'entityType', "outcome"->'receipt'->>'kind', 'entityId', "outcome"->'receipt'->'id')
  END)
WHERE "outcome"->>'status' = 'executed'
  AND "outcome"->'receipt'->>'kind' IN ('task', 'project', 'contact', 'crm', 'deleted');

--> statement-breakpoint
-- Step: 0024_turn_source_messages
ALTER TABLE "agent_turns" ADD CONSTRAINT "agent_turns_organization_unique" UNIQUE("organization_id","id");--> statement-breakpoint
CREATE TABLE "agent_turn_source_messages" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" text NOT NULL,
	"turn_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"message_id" uuid NOT NULL,
	CONSTRAINT "agent_turn_source_messages_unique" UNIQUE("turn_id","message_id")
);
--> statement-breakpoint
ALTER TABLE "agent_turn_source_messages" ADD CONSTRAINT "agent_turn_source_messages_turn_fk" FOREIGN KEY ("organization_id","turn_id") REFERENCES "public"."agent_turns"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_turn_source_messages" ADD CONSTRAINT "agent_turn_source_messages_message_fk" FOREIGN KEY ("conversation_id","message_id") REFERENCES "public"."messaging_messages"("conversation_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_turn_source_messages_message_idx" ON "agent_turn_source_messages" USING btree ("conversation_id","message_id");

--> statement-breakpoint
-- Step: 0025_turn_source_messages_backfill
-- A turn's source messages move from the agent_turns.source_messages copy into
-- agent_turn_source_messages. Only messages that still exist in the named conversation move;
-- their thread and time are read from the message. request_anchors is derived from the turn's
-- work items and their requests from now on, so it has nothing to copy.
INSERT INTO "agent_turn_source_messages" ("organization_id", "turn_id", "conversation_id",
  "message_id")
SELECT t."organization_id", t."id", m."conversation_id", m."id"
FROM "agent_turns" t
CROSS JOIN LATERAL jsonb_array_elements(t."source_messages") AS s(source)
JOIN "messaging_messages" m ON m."id" = (s.source->>'messageId')::uuid
  AND m."conversation_id" = (s.source->>'conversationId')::uuid
ON CONFLICT ("turn_id", "message_id") DO NOTHING;

--> statement-breakpoint
-- Step: 0026_drop_turn_message_copies
ALTER TABLE "agent_turns" DROP COLUMN "source_messages";--> statement-breakpoint
ALTER TABLE "agent_turns" DROP COLUMN "request_anchors";
--> statement-breakpoint
-- Step: 0027_record_discussions
ALTER TABLE "messaging_conversations" ADD COLUMN "subject_entity_id" uuid;--> statement-breakpoint
ALTER TABLE "messaging_conversations" ADD CONSTRAINT "messaging_conversation_subject_fk" FOREIGN KEY ("organization_id","subject_entity_id") REFERENCES "public"."entities"("organization_id","entity_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messaging_conversations" ADD CONSTRAINT "messaging_conversation_subject_unique" UNIQUE("subject_entity_id");--> statement-breakpoint
ALTER TABLE "messaging_conversations" ADD CONSTRAINT "messaging_discussion_check" CHECK (("messaging_conversations"."subject_entity_id" IS NOT NULL) = ("messaging_conversations"."kind" = 'discussion') AND ("messaging_conversations"."subject_entity_id" IS NULL OR ("messaging_conversations"."private" AND "messaging_conversations"."dm_key" IS NULL)));
--> statement-breakpoint
-- Step: 0028_record_discussions_backfill
-- A task discussion becomes a record discussion: the task moves to subject_entity_id and the
-- conversation kind becomes 'discussion'. Clearing task_entity_id in the same statement keeps
-- both the old task check and the new discussion check true for every row.
UPDATE "messaging_conversations"
SET "subject_entity_id" = "task_entity_id", "kind" = 'discussion', "task_entity_id" = NULL
WHERE "task_entity_id" IS NOT NULL;

--> statement-breakpoint
-- Step: 0029_drop_task_discussion_column
ALTER TABLE "messaging_conversations" DROP CONSTRAINT "messaging_conversation_task_unique";--> statement-breakpoint
ALTER TABLE "messaging_conversations" DROP CONSTRAINT "messaging_task_discussion_check";--> statement-breakpoint
ALTER TABLE "messaging_conversations" DROP CONSTRAINT "messaging_conversations_organization_id_task_entity_id_tasks_organization_id_entity_id_fk";
--> statement-breakpoint
ALTER TABLE "messaging_conversations" DROP COLUMN "task_entity_id";
--> statement-breakpoint
-- Step: 0030_entity_attachments
CREATE TABLE "entity_attachments" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"file_organization_id" text NOT NULL,
	"file_id" uuid NOT NULL,
	"file_purpose" text DEFAULT 'file' NOT NULL,
	"added_by_actor_entity_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"organization_id" text NOT NULL,
	"entity_id" uuid NOT NULL,
	CONSTRAINT "entity_attachment_file_unique" UNIQUE("entity_id","file_id"),
	CONSTRAINT "entity_attachment_organization" CHECK ("entity_attachments"."organization_id" = "entity_attachments"."file_organization_id"),
	CONSTRAINT "entity_attachment_purpose" CHECK ("entity_attachments"."file_purpose" = 'file'),
	CONSTRAINT "entity_attachment_position" CHECK ("entity_attachments"."position" >= 0)
);
--> statement-breakpoint
ALTER TABLE "entity_attachments" ADD CONSTRAINT "entity_attachment_entity_fk" FOREIGN KEY ("organization_id","entity_id") REFERENCES "public"."entities"("organization_id","entity_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity_attachments" ADD CONSTRAINT "entity_attachment_file_fk" FOREIGN KEY ("file_organization_id","file_id","file_purpose") REFERENCES "public"."stored_files"("organization_id","id","purpose") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity_attachments" ADD CONSTRAINT "entity_attachment_actor_fk" FOREIGN KEY ("file_organization_id","added_by_actor_entity_id") REFERENCES "public"."actors"("organization_id","entity_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "entity_attachment_file_idx" ON "entity_attachments" USING btree ("file_id");
--> statement-breakpoint
-- Step: 0031_entity_attachments_backfill
-- Task attachments become record attachments. Each row keeps its ID, file, position, actor and
-- time, so file locators and storage references stay the same; the task is the record.
INSERT INTO "entity_attachments" ("id", "file_organization_id", "file_id", "file_purpose",
  "added_by_actor_entity_id", "position", "created_at", "organization_id", "entity_id")
SELECT "id", "file_organization_id", "file_id", "file_purpose", "added_by_actor_entity_id",
  "position", "created_at", "organization_id", "task_entity_id"
FROM "task_attachments"
ON CONFLICT DO NOTHING;

--> statement-breakpoint
-- Step: 0032_drop_task_attachments
DROP TABLE "task_attachments" CASCADE;
--> statement-breakpoint
-- Step: 0033_companies_in_core
-- CRM accounts become core companies, and CRM affiliations become contact affiliations. The rows
-- keep their IDs; only names change. Renaming an enum value keeps its stored rows, so every
-- entities, entity_activity and message_entity_references row of an account becomes a company.
ALTER TYPE "public"."entity_type" RENAME VALUE 'account' TO 'company';--> statement-breakpoint
ALTER TABLE "crm_accounts" RENAME TO "companies";--> statement-breakpoint
ALTER INDEX "crm_accounts_pkey" RENAME TO "companies_pkey";--> statement-breakpoint
ALTER TABLE "companies" RENAME CONSTRAINT "crm_accounts_organization_id_entity_id_unique" TO "companies_organization_id_entity_id_unique";--> statement-breakpoint
ALTER TABLE "companies" RENAME CONSTRAINT "crm_accounts_organization_id_entity_id_entity_type_entities_organization_id_entity_id_entity_type_fk" TO "companies_organization_id_entity_id_entity_type_entities_organization_id_entity_id_entity_type_fk";--> statement-breakpoint
ALTER TABLE "companies" DROP CONSTRAINT "crm_account_type";--> statement-breakpoint
ALTER TABLE "companies" ADD CONSTRAINT "companies_type" CHECK ("companies"."entity_type"::text = 'company');--> statement-breakpoint
ALTER TABLE "crm_affiliations" RENAME TO "contact_affiliations";--> statement-breakpoint
ALTER INDEX "crm_affiliations_pkey" RENAME TO "contact_affiliations_pkey";--> statement-breakpoint
ALTER TABLE "contact_affiliations" RENAME COLUMN "account_entity_id" TO "company_entity_id";--> statement-breakpoint
ALTER TABLE "contact_affiliations" RENAME CONSTRAINT "crm_affiliations_organization_id_contact_entity_id_account_entity_id_unique" TO "contact_affiliations_organization_id_contact_entity_id_company_entity_id_unique";--> statement-breakpoint
ALTER TABLE "contact_affiliations" RENAME CONSTRAINT "crm_affiliations_organization_id_contact_entity_id_contacts_organization_id_entity_id_fk" TO "contact_affiliations_organization_id_contact_entity_id_contacts_organization_id_entity_id_fk";--> statement-breakpoint
ALTER TABLE "contact_affiliations" RENAME CONSTRAINT "crm_affiliations_organization_id_account_entity_id_crm_accounts_organization_id_entity_id_fk" TO "contact_affiliations_organization_id_company_entity_id_companies_organization_id_entity_id_fk";--> statement-breakpoint
ALTER INDEX "crm_affiliations_account_idx" RENAME TO "contact_affiliations_company_idx";--> statement-breakpoint
ALTER INDEX "crm_affiliations_primary_unique" RENAME TO "contact_affiliations_primary_unique";--> statement-breakpoint
ALTER TABLE "crm_deals" RENAME COLUMN "account_entity_id" TO "company_entity_id";--> statement-breakpoint
ALTER TABLE "crm_deals" RENAME CONSTRAINT "crm_deals_organization_id_account_entity_id_crm_accounts_organization_id_entity_id_fk" TO "crm_deals_organization_id_company_entity_id_companies_organization_id_entity_id_fk";

--> statement-breakpoint
-- Step: 0034_companies_backfill
-- Companies are shared with every member of the organization, like contacts: members edit them
-- and admins manage them, and grants on their containers are ignored. The grants that CRM
-- accounts had would never be read again, and would silently decide access if the type ever
-- went back to grant sharing, so they are removed. Companies have no responsible owner either.
DELETE FROM "entity_grants" AS "grants"
USING "entities"
WHERE "entities"."organization_id" = "grants"."organization_id"
  AND "entities"."entity_id" = "grants"."entity_id"
  AND "entities"."entity_type" = 'company';--> statement-breakpoint
UPDATE "entities" SET "responsible_actor_entity_id" = NULL
WHERE "entity_type" = 'company' AND "responsible_actor_entity_id" IS NOT NULL;--> statement-breakpoint
-- A deal's change history names the field it changed. The account field is now the company.
UPDATE "entity_activity"
SET "changed_fields" = (
  SELECT jsonb_agg(CASE WHEN "field" = '"account"'::jsonb THEN '"company"'::jsonb ELSE "field" END
    ORDER BY "position")
  FROM jsonb_array_elements("entity_activity"."changed_fields") WITH ORDINALITY AS "fields"("field", "position")
)
WHERE "changed_fields" ? 'account';--> statement-breakpoint
-- Company writes record their retries under the contacts domain's operation, and the agent tools
-- that wrote accounts and affiliations take company and contact names. Stored calls keep working
-- under the new names: receipts replay, and interfaces call the new names.
UPDATE "idempotent_requests" SET "operation" = 'company' WHERE "operation" = 'crm_account';--> statement-breakpoint
CREATE TEMPORARY TABLE "renamed_tools" ("old_name" text PRIMARY KEY, "new_name" text NOT NULL);--> statement-breakpoint
INSERT INTO "renamed_tools" VALUES
  ('create_crm_account', 'create_company'),
  ('update_crm_account', 'update_company'),
  ('set_crm_affiliation', 'set_contact_affiliation'),
  ('remove_crm_affiliation', 'remove_contact_affiliation');--> statement-breakpoint
UPDATE "idempotent_requests" SET "operation" = "renamed_tools"."new_name"
FROM "renamed_tools" WHERE "idempotent_requests"."operation" = "renamed_tools"."old_name";--> statement-breakpoint
-- None of these tools waits for approval, so no pending proposal calls them; the history of
-- requests shows the current names and fields.
UPDATE "agent_requests"
SET "proposed_action" = jsonb_build_object('tool', "renamed_tools"."new_name", 'input',
  CASE WHEN "proposed_action" -> 'input' ? 'accountEntityId'
    THEN (("proposed_action" -> 'input') - 'accountEntityId')
      || jsonb_build_object('companyEntityId', "proposed_action" -> 'input' -> 'accountEntityId')
    ELSE "proposed_action" -> 'input' END)
FROM "renamed_tools"
WHERE "agent_requests"."proposed_action" ->> 'tool' = "renamed_tools"."old_name";--> statement-breakpoint
-- A receipt names its record's entity type, which is now company.
UPDATE "agent_requests"
SET "outcome" = jsonb_set("outcome", '{receipt,entityType}', '"company"'::jsonb)
WHERE "outcome" -> 'receipt' ->> 'kind' = 'record'
  AND "outcome" -> 'receipt' ->> 'entityType' = 'account';--> statement-breakpoint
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

--> statement-breakpoint
-- Step: 0035_interaction_participants
CREATE TYPE "public"."interaction_participant_role" AS ENUM('participant', 'organizer');--> statement-breakpoint
CREATE TABLE "interaction_participants" (
	"organization_id" text NOT NULL,
	"interaction_entity_id" uuid NOT NULL,
	"contact_entity_id" uuid NOT NULL,
	"role" "interaction_participant_role" DEFAULT 'participant' NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	CONSTRAINT "interaction_participants_organization_id_interaction_entity_id_contact_entity_id_pk" PRIMARY KEY("organization_id","interaction_entity_id","contact_entity_id")
);
--> statement-breakpoint
ALTER TABLE "contact_interactions" DROP CONSTRAINT "contact_interactions_organization_id_entity_id_contact_entity_id_entities_organization_id_entity_id_access_entity_id_fk";
--> statement-breakpoint
ALTER TABLE "contact_interactions" ADD CONSTRAINT "contact_interactions_org_entity_unique" UNIQUE("organization_id","entity_id");--> statement-breakpoint
ALTER TABLE "interaction_participants" ADD CONSTRAINT "interaction_participants_interaction_fk" FOREIGN KEY ("organization_id","interaction_entity_id") REFERENCES "public"."contact_interactions"("organization_id","entity_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interaction_participants" ADD CONSTRAINT "interaction_participants_organization_id_contact_entity_id_contacts_organization_id_entity_id_fk" FOREIGN KEY ("organization_id","contact_entity_id") REFERENCES "public"."contacts"("organization_id","entity_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "interaction_participants_timeline_idx" ON "interaction_participants" USING btree ("organization_id","contact_entity_id","occurred_at" DESC NULLS LAST,"interaction_entity_id" DESC NULLS LAST);

--> statement-breakpoint
-- Step: 0036_interaction_participants_backfill
-- An interaction is now one record with many participant contacts, shared with every member of
-- the organization like contacts. Before, each contact had its own copy: a calendar meeting with
-- five outside people made five interactions with the same source key.
--
-- 1. Choose one interaction for each outside occurrence (organization and source key): the
--    oldest live copy, or the oldest copy when every copy is deleted.
CREATE TEMPORARY TABLE "interaction_merge" AS
SELECT "copies"."organization_id", "copies"."entity_id" AS "duplicate_id", "copies"."survivor_id"
FROM (
  SELECT "interactions"."organization_id", "interactions"."entity_id",
    first_value("interactions"."entity_id") OVER (
      PARTITION BY "interactions"."organization_id", "interactions"."source_key"
      ORDER BY ("entities"."deleted_at" IS NOT NULL), "interactions"."entity_id"
    ) AS "survivor_id"
  FROM "contact_interactions" AS "interactions"
  JOIN "entities" ON "entities"."organization_id" = "interactions"."organization_id"
    AND "entities"."entity_id" = "interactions"."entity_id"
  WHERE "interactions"."source_key" IS NOT NULL
) AS "copies"
WHERE "copies"."entity_id" <> "copies"."survivor_id";--> statement-breakpoint
-- 2. Every interaction's contact becomes a participant of the interaction that stays. A deleted
--    copy's contact joins only when every copy is deleted: someone removed it on purpose.
INSERT INTO "interaction_participants"
  ("organization_id", "interaction_entity_id", "contact_entity_id", "occurred_at")
SELECT "interactions"."organization_id",
  coalesce("merge"."survivor_id", "interactions"."entity_id"),
  "interactions"."contact_entity_id",
  "kept"."occurred_at"
FROM "contact_interactions" AS "interactions"
JOIN "entities" ON "entities"."organization_id" = "interactions"."organization_id"
  AND "entities"."entity_id" = "interactions"."entity_id"
LEFT JOIN "interaction_merge" AS "merge" ON "merge"."organization_id" = "interactions"."organization_id"
  AND "merge"."duplicate_id" = "interactions"."entity_id"
JOIN "contact_interactions" AS "kept" ON "kept"."organization_id" = "interactions"."organization_id"
  AND "kept"."entity_id" = coalesce("merge"."survivor_id", "interactions"."entity_id")
JOIN "entities" AS "kept_entity" ON "kept_entity"."organization_id" = "kept"."organization_id"
  AND "kept_entity"."entity_id" = "kept"."entity_id"
WHERE "merge"."duplicate_id" IS NULL
  OR "entities"."deleted_at" IS NULL
  OR "kept_entity"."deleted_at" IS NOT NULL
ON CONFLICT DO NOTHING;--> statement-breakpoint
-- 3. What pointed at a copy now points at the interaction that stays. Links and references are
--    copied, skipping ones the interaction already has; the originals go with the copy.
INSERT INTO "entity_links"
  ("organization_id", "source_entity_id", "target_entity_id", "relation_type",
    "created_by_actor_entity_id", "created_at")
SELECT "links"."organization_id",
  CASE WHEN "links"."relation_type" = 'related_to'
    THEN least("moved"."source_id", "moved"."target_id") ELSE "moved"."source_id" END,
  CASE WHEN "links"."relation_type" = 'related_to'
    THEN greatest("moved"."source_id", "moved"."target_id") ELSE "moved"."target_id" END,
  "links"."relation_type", "links"."created_by_actor_entity_id", "links"."created_at"
FROM "entity_links" AS "links"
LEFT JOIN "interaction_merge" AS "source" ON "source"."organization_id" = "links"."organization_id"
  AND "source"."duplicate_id" = "links"."source_entity_id"
LEFT JOIN "interaction_merge" AS "target" ON "target"."organization_id" = "links"."organization_id"
  AND "target"."duplicate_id" = "links"."target_entity_id"
CROSS JOIN LATERAL (
  SELECT coalesce("source"."survivor_id", "links"."source_entity_id") AS "source_id",
    coalesce("target"."survivor_id", "links"."target_entity_id") AS "target_id"
) AS "moved"
WHERE ("source"."duplicate_id" IS NOT NULL OR "target"."duplicate_id" IS NOT NULL)
  AND "moved"."source_id" <> "moved"."target_id"
ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "message_entity_references"
  ("organization_id", "conversation_id", "message_id", "entity_id", "entity_type", "purpose",
    "created_by_actor_entity_id", "created_at")
SELECT "refs"."organization_id", "refs"."conversation_id", "refs"."message_id",
  "merge"."survivor_id", "refs"."entity_type", "refs"."purpose",
  "refs"."created_by_actor_entity_id", "refs"."created_at"
FROM "message_entity_references" AS "refs"
JOIN "interaction_merge" AS "merge" ON "merge"."organization_id" = "refs"."organization_id"
  AND "merge"."duplicate_id" = "refs"."entity_id"
ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "table_row_references"
  ("organization_id", "table_entity_id", "row_entity_id", "column_id", "referenced_entity_id",
    "position")
SELECT "refs"."organization_id", "refs"."table_entity_id", "refs"."row_entity_id",
  "refs"."column_id", "merge"."survivor_id", "refs"."position"
FROM "table_row_references" AS "refs"
JOIN "interaction_merge" AS "merge" ON "merge"."organization_id" = "refs"."organization_id"
  AND "merge"."duplicate_id" = "refs"."referenced_entity_id"
ON CONFLICT DO NOTHING;--> statement-breakpoint
UPDATE "notifications" SET "entity_id" = "merge"."survivor_id"
FROM "interaction_merge" AS "merge"
WHERE "merge"."organization_id" = "notifications"."organization_id"
  AND "merge"."duplicate_id" = "notifications"."entity_id";--> statement-breakpoint
-- A contact's history names the interaction it is about; retries name the record they made.
UPDATE "entity_activity" SET "related_entity_id" = "merge"."survivor_id"
FROM "interaction_merge" AS "merge"
WHERE "merge"."organization_id" = "entity_activity"."organization_id"
  AND "merge"."duplicate_id" = "entity_activity"."related_entity_id";--> statement-breakpoint
UPDATE "idempotent_requests" SET "entity_id" = "merge"."survivor_id"
FROM "interaction_merge" AS "merge"
WHERE "merge"."organization_id" = "idempotent_requests"."organization_id"
  AND "merge"."duplicate_id" = "idempotent_requests"."entity_id";--> statement-breakpoint
UPDATE "agent_requests"
SET "proposed_action" = jsonb_set("proposed_action", '{input,entityId}', to_jsonb("merge"."survivor_id"::text))
FROM "interaction_merge" AS "merge"
WHERE "merge"."organization_id" = "agent_requests"."organization_id"
  AND "agent_requests"."proposed_action" -> 'input' ->> 'entityId' = "merge"."duplicate_id"::text;--> statement-breakpoint
UPDATE "agent_requests"
SET "outcome" = jsonb_set("outcome", '{receipt,entityId}', to_jsonb("merge"."survivor_id"::text))
FROM "interaction_merge" AS "merge"
WHERE "merge"."organization_id" = "agent_requests"."organization_id"
  AND "agent_requests"."outcome" -> 'receipt' ->> 'entityId' = "merge"."duplicate_id"::text;--> statement-breakpoint
-- A copy's files and discussion move to the interaction that stays, unless it already has the
-- same file or its own discussion.
UPDATE "entity_attachments" SET "entity_id" = "merge"."survivor_id"
FROM "interaction_merge" AS "merge"
WHERE "merge"."organization_id" = "entity_attachments"."organization_id"
  AND "merge"."duplicate_id" = "entity_attachments"."entity_id"
  AND NOT EXISTS (
    SELECT 1 FROM "entity_attachments" AS "kept"
    WHERE "kept"."entity_id" = "merge"."survivor_id"
      AND "kept"."file_id" = "entity_attachments"."file_id"
  );--> statement-breakpoint
UPDATE "messaging_conversations" SET "subject_entity_id" = "moved"."survivor_id"
FROM (
  SELECT DISTINCT ON ("merge"."survivor_id") "conversations"."id", "merge"."survivor_id"
  FROM "interaction_merge" AS "merge"
  JOIN "messaging_conversations" AS "conversations"
    ON "conversations"."organization_id" = "merge"."organization_id"
    AND "conversations"."subject_entity_id" = "merge"."duplicate_id"
  WHERE NOT EXISTS (
    SELECT 1 FROM "messaging_conversations" AS "kept"
    WHERE "kept"."subject_entity_id" = "merge"."survivor_id"
  )
  ORDER BY "merge"."survivor_id", "conversations"."created_at"
) AS "moved"
WHERE "messaging_conversations"."id" = "moved"."id";--> statement-breakpoint
-- 4. The copies go. Deleting the entity removes the interaction row, its own history, its links,
--    references and table cells.
DELETE FROM "entities" USING "interaction_merge" AS "merge"
WHERE "entities"."organization_id" = "merge"."organization_id"
  AND "entities"."entity_id" = "merge"."duplicate_id";--> statement-breakpoint
DROP TABLE "interaction_merge";--> statement-breakpoint
-- 5. An interaction is its own access container now, not its contact's child. Members read and
--    edit it, so it needs no grants.
UPDATE "entities" SET "access_entity_id" = "entity_id"
WHERE "entity_type" = 'contact_interaction' AND "access_entity_id" <> "entity_id";

--> statement-breakpoint
-- Step: 0037_interactions_drop_contact_column
ALTER TABLE "contact_interactions" DROP CONSTRAINT "contact_interactions_org_entity_contact_unique";--> statement-breakpoint
ALTER TABLE "contact_interactions" DROP CONSTRAINT "contact_interactions_organization_id_contact_entity_id_contacts_organization_id_entity_id_fk";
--> statement-breakpoint
DROP INDEX "contact_interactions_timeline_idx";--> statement-breakpoint
DROP INDEX "contact_interactions_source_unique";--> statement-breakpoint
CREATE UNIQUE INDEX "contact_interactions_org_source_unique" ON "contact_interactions" USING btree ("organization_id","source_key") WHERE "contact_interactions"."source_key" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "contact_interactions" DROP COLUMN "contact_entity_id";
--> statement-breakpoint
-- Step: 0038_generic_record_tools
-- Custom SQL migration file, put your code below! --
-- Only read tools are removed. They were never proposed and never claimed request-ledger
-- operations, so agent_requests and idempotent_requests need no write-name migration.
-- Keep old interface versions immutable. Direct dot calls are rewritten in a new version.
-- The wrapper preserves each old call's detail-shaped result and accepts arbitrary expressions
-- as its input, without trying to parse nested JavaScript object literals in SQL.
CREATE FUNCTION pg_temp.record_tool_script(body text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  result text := '';
  i integer := 1;
  start_at integer;
  quote text;
  ch text;
  matched text[];
  field text;
  in_class boolean;
BEGIN
  WHILE i <= length(body) LOOP
    ch := substr(body, i, 1);
    IF ch IN ('''', '"', '`') THEN
      -- Do not rewrite quoted data or comments. Template interpolation is deliberately left
      -- alone too: it needs a JavaScript parser rather than a lossy SQL rewrite.
      quote := ch;
      start_at := i;
      i := i + 1;
      WHILE i <= length(body) LOOP
        ch := substr(body, i, 1);
        i := i + 1;
        IF ch = chr(92) THEN i := i + 1;
        ELSIF ch = quote THEN EXIT;
        END IF;
      END LOOP;
      result := result || substr(body, start_at, i - start_at);
    ELSIF substr(body, i, 2) = '//' THEN
      start_at := i;
      WHILE i <= length(body) AND substr(body, i, 1) <> chr(10) LOOP i := i + 1; END LOOP;
      result := result || substr(body, start_at, i - start_at);
    ELSIF substr(body, i, 2) = '/*' THEN
      start_at := i;
      i := i + 2;
      WHILE i <= length(body) AND substr(body, i, 2) <> '*/' LOOP i := i + 1; END LOOP;
      i := least(i + 2, length(body) + 1);
      result := result || substr(body, start_at, i - start_at);
    ELSIF ch = '/' AND (
      right(rtrim(substr(body, 1, i - 1)), 1) IN ('', '(', '=', ':', ',', '[', '!', '&', '|', '?', '{', '}', ';', '>')
      OR substr(body, 1, i - 1) ~ '\m(return|throw|case)[[:space:]]*$'
    ) THEN
      -- A regexp literal is data, including its character classes and escaped slashes.
      start_at := i;
      i := i + 1;
      in_class := false;
      WHILE i <= length(body) LOOP
        ch := substr(body, i, 1);
        i := i + 1;
        IF ch = chr(92) THEN i := i + 1;
        ELSIF ch = '[' THEN in_class := true;
        ELSIF ch = ']' THEN in_class := false;
        ELSIF ch = '/' AND NOT in_class THEN EXIT;
        END IF;
      END LOOP;
      result := result || substr(body, start_at, i - start_at);
    ELSE
      matched := NULL;
      IF ch = 's' AND (i = 1 OR substr(body, i - 1, 1) !~ '[[:alnum:]_$.]') THEN
        matched := regexp_match(substr(body, i),
          '^(substrate[[:space:]]*\.[[:space:]]*(get_task|get_project|get_crm_record|get_contact|get_company|get_interaction|get_table|get_table_row|get_interface|get_calendar_event|list_activity)[[:space:]]*)\(');
      END IF;
      IF matched IS NOT NULL THEN
        IF matched[2] = 'list_activity' THEN
          result := result || '(({ entityId, ...input }) => substrate.list_activity({ ...input, recordId: input.recordId ?? entityId }))';
        ELSE
          field := CASE matched[2]
            WHEN 'get_task' THEN 'taskId'
            WHEN 'get_project' THEN 'projectId'
            WHEN 'get_table' THEN 'tableId'
            WHEN 'get_table_row' THEN 'rowId'
            WHEN 'get_interface' THEN 'interfaceId'
            WHEN 'get_calendar_event' THEN 'eventId'
            ELSE 'entityId' END;
          result := result || '((input) => substrate.get_record({ recordId: input.'
            || field || ' }).then(record => record.detail))';
        END IF;
        i := i + length(matched[1]);
      ELSE
        result := result || ch;
        i := i + 1;
      END IF;
    END IF;
  END LOOP;
  RETURN result;
END $$;--> statement-breakpoint
DO $$
DECLARE
  current_row record;
  action record;
  definition jsonb;
  script text;
BEGIN
  FOR current_row IN
    SELECT versions.*
    FROM interface_versions versions
    JOIN interfaces ON interfaces.organization_id = versions.organization_id
      AND interfaces.entity_id = versions.interface_entity_id
      AND interfaces.current_version = versions.version
  LOOP
    definition := current_row.definition;
    IF jsonb_typeof(definition #> '{scripts,load}') = 'string' THEN
      script := pg_temp.record_tool_script(definition #>> '{scripts,load}');
      definition := jsonb_set(definition, '{scripts,load}', to_jsonb(script));
    END IF;
    FOR action IN SELECT key, value FROM jsonb_each(coalesce(definition #> '{scripts,actions}', '{}'::jsonb)) LOOP
      script := pg_temp.record_tool_script(action.value #>> '{}');
      definition := jsonb_set(definition, ARRAY['scripts', 'actions', action.key], to_jsonb(script));
    END LOOP;
    IF definition <> current_row.definition THEN
      INSERT INTO interface_versions
        (organization_id, interface_entity_id, version, definition, actor_entity_id)
      VALUES (current_row.organization_id, current_row.interface_entity_id,
        current_row.version + 1, definition, current_row.actor_entity_id);
      UPDATE interfaces SET current_version = current_row.version + 1
      WHERE organization_id = current_row.organization_id AND entity_id = current_row.interface_entity_id;
      UPDATE entities SET updated_at = now()
      WHERE organization_id = current_row.organization_id AND entity_id = current_row.interface_entity_id;
    END IF;
  END LOOP;
END $$;--> statement-breakpoint
DROP FUNCTION pg_temp.record_tool_script(text);
