ALTER TABLE "user_agents" DROP CONSTRAINT "user_agents_kind_check";--> statement-breakpoint
ALTER TABLE "stored_files" DROP CONSTRAINT "stored_file_owner";--> statement-breakpoint
ALTER TABLE "table_columns" DROP CONSTRAINT "table_columns_reference_target_check";--> statement-breakpoint
ALTER TABLE "notification_preferences" DROP CONSTRAINT "notification_schedule_check";--> statement-breakpoint
-- Revalidate existing references after PostgreSQL recomputes the stored discriminator.
ALTER TABLE "object_extension_references" DROP CONSTRAINT "obj_ext_refs_target_type_fk";--> statement-breakpoint
ALTER TABLE "object_extension_references" ALTER COLUMN "referenced_entity_type" SET EXPRESSION AS (CASE WHEN kind <> 'record' THEN 'table_row'::entity_type END);--> statement-breakpoint
ALTER TABLE "object_extension_references" ADD CONSTRAINT "obj_ext_refs_target_type_fk" FOREIGN KEY ("organization_id","referenced_entity_id","referenced_entity_type") REFERENCES "public"."entities"("organization_id","entity_id","entity_type");--> statement-breakpoint
ALTER TABLE "user_agents" ADD CONSTRAINT "user_agents_kind_check" CHECK (("user_agents"."harness" IS NOT NULL OR "user_agents"."provider" IS NOT NULL)
        AND ("user_agents"."kind" = 'harness') = ("user_agents"."harness" IS NOT NULL)
        AND ("user_agents"."kind" = 'external') = ("user_agents"."provider" IS NOT NULL)
        AND ("user_agents"."kind" = 'harness' OR (NOT "user_agents"."is_default" AND "user_agents"."home_device_id" IS NULL
          AND "user_agents"."model" IS NULL AND "user_agents"."memory_model" IS NULL)));--> statement-breakpoint
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_file_owner" CHECK (("stored_files"."purpose" = 'avatar' AND "stored_files"."owner_user_id" IS NOT NULL AND "stored_files"."organization_id" IS NULL AND "stored_files"."uploaded_by" IS NOT DISTINCT FROM "stored_files"."owner_user_id") OR ("stored_files"."purpose" IN ('organization-logo', 'file') AND "stored_files"."organization_id" IS NOT NULL AND "stored_files"."owner_user_id" IS NULL));--> statement-breakpoint
ALTER TABLE "table_columns" ADD CONSTRAINT "table_columns_reference_target_check" CHECK ("table_columns"."reference_target_table_id" IS NULL OR
        ("table_columns"."reference_target_table_id" <> '00000000-0000-0000-0000-000000000000'::uuid
          AND "table_columns"."definition"->>'type' = 'record'
          AND "table_columns"."definition"->'types' = '["table_row"]'::jsonb) IS TRUE);--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_schedule_check" CHECK (("notification_preferences"."schedule_days" IS NULL AND "notification_preferences"."schedule_start" IS NULL AND "notification_preferences"."schedule_end" IS NULL AND "notification_preferences"."schedule_time_zone" IS NULL)
        OR ("notification_preferences"."schedule_days" BETWEEN 1 AND 127
          AND "notification_preferences"."schedule_start" BETWEEN 0 AND 1439
          AND "notification_preferences"."schedule_end" BETWEEN 0 AND 1439
          AND "notification_preferences"."schedule_start" <> "notification_preferences"."schedule_end"
          AND length("notification_preferences"."schedule_time_zone") BETWEEN 1 AND 100) IS TRUE);
