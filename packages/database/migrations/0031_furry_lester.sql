UPDATE "actors" SET "disabled_at" = now()
FROM "user_agents"
WHERE "actors"."user_agent_id" = "user_agents"."id"
  AND "actors"."organization_id" <> "user_agents"."organization_id"
  AND "actors"."disabled_at" IS NULL;--> statement-breakpoint
ALTER TABLE "user_agents" ALTER COLUMN "organization_id" SET NOT NULL;
