ALTER TABLE "user_agents" ADD COLUMN "is_default" boolean DEFAULT false NOT NULL;--> statement-breakpoint
UPDATE "user_agents"
SET "is_default" = true
WHERE "id" IN (
  SELECT DISTINCT ON ("user_id") "id"
  FROM "user_agents"
  WHERE "deleted_at" IS NULL
  ORDER BY "user_id", "id"
);--> statement-breakpoint
CREATE UNIQUE INDEX "user_agents_default_unique" ON "user_agents" USING btree ("user_id") WHERE "user_agents"."is_default" = true;
