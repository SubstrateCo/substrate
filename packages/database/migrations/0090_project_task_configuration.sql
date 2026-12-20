ALTER TABLE "projects" ADD COLUMN "task_configuration" jsonb;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "task_configuration_revision" integer DEFAULT 0 NOT NULL;
