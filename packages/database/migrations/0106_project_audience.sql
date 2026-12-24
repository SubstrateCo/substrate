ALTER TABLE "entities" ADD COLUMN "workspace_level" "permission_level";
--> statement-breakpoint
ALTER TABLE "entities" ADD CONSTRAINT "entities_project_workspace_level" CHECK (
  "workspace_level" IS NULL OR
  ("entity_type" = 'project' AND "access_entity_id" = "entity_id" AND "workspace_level" IN ('view', 'edit'))
);
