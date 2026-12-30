ALTER TABLE "entities" DROP CONSTRAINT "entities_project_workspace_level";--> statement-breakpoint
ALTER TABLE "entities" ADD CONSTRAINT "entities_project_workspace_level" CHECK ("entities"."workspace_level" IS NULL OR
      ("entities"."entity_type"::text IN ('project', 'table', 'file', 'file_folder', 'interface')
       AND "entities"."access_entity_id" = "entities"."entity_id"
       AND "entities"."workspace_level" IN ('view', 'edit')));--> statement-breakpoint
-- 0117 can add 'interface' in this transaction. Compare labels as text until it commits.
UPDATE entity_grants AS g
SET level = 'view'
FROM entities AS e
WHERE e.organization_id = g.organization_id AND e.entity_id = g.entity_id
  AND e.entity_type::text IN ('file', 'file_folder', 'interface')
  AND g.level = 'comment';--> statement-breakpoint
UPDATE access_requests AS r
SET level = 'view'
FROM entities AS e
WHERE e.organization_id = r.organization_id AND e.entity_id = r.resource_entity_id
  AND e.entity_type::text IN ('file', 'file_folder', 'interface')
  AND r.level = 'comment' AND r.status = 'pending';--> statement-breakpoint
DO $$
DECLARE
  recipient name := public.workspace_runtime_role();
BEGIN
  IF recipient IS NULL THEN RETURN; END IF;
  EXECUTE format('GRANT UPDATE (workspace_level) ON TABLE public.entities TO %I', recipient);
END
$$;
