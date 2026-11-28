DROP TABLE "user_apps" CASCADE;--> statement-breakpoint
UPDATE "user_agents"
SET "disabled_apps" = "disabled_apps" - 'inbox'
WHERE "disabled_apps" ? 'inbox';
