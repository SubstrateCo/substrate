-- Activity is kept for contacts, accounts and deals, so the table and its constraints lose the
-- crm_ prefix. Renaming keeps every row, key and index in place.
ALTER TABLE "crm_activity_events" RENAME TO "record_activity_events";--> statement-breakpoint
ALTER TABLE "record_activity_events" RENAME CONSTRAINT "crm_activity_events_pkey" TO "record_activity_events_pkey";--> statement-breakpoint
ALTER TABLE "record_activity_events" RENAME CONSTRAINT "crm_activity_events_organization_id_organization_id_fk" TO "record_activity_events_organization_id_organization_id_fk";--> statement-breakpoint
ALTER TABLE "record_activity_events" RENAME CONSTRAINT "crm_activity_entity_fk" TO "record_activity_entity_fk";--> statement-breakpoint
ALTER TABLE "record_activity_events" RENAME CONSTRAINT "crm_activity_actor_fk" TO "record_activity_actor_fk";--> statement-breakpoint
ALTER TABLE "record_activity_events" RENAME CONSTRAINT "crm_activity_related_fk" TO "record_activity_related_fk";--> statement-breakpoint
ALTER INDEX "crm_activity_page_idx" RENAME TO "record_activity_page_idx";--> statement-breakpoint
-- list_crm_activity became the core list_activity tool. The tool is read-only and takes no
-- approval, so no receipt or proposal names it. A published interface version never changes, so
-- an interface whose current version calls it gets a new version with the new name.
DO $$
DECLARE
  current_row record;
  body text;
BEGIN
  FOR current_row IN
    SELECT "versions".*
    FROM "interface_versions" AS "versions"
    JOIN "interfaces" ON "interfaces"."organization_id" = "versions"."organization_id"
      AND "interfaces"."entity_id" = "versions"."interface_entity_id"
      AND "interfaces"."current_version" = "versions"."version"
  LOOP
    body := regexp_replace(current_row."definition"::text, '\mlist_crm_activity\M', 'list_activity', 'g');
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
END $$;
