ALTER TABLE "user_agents" ADD COLUMN "marketplace" jsonb;--> statement-breakpoint
ALTER TABLE "user_agents" ADD COLUMN "marketplace_install_key" uuid;--> statement-breakpoint
CREATE UNIQUE INDEX "user_agents_marketplace_install_unique" ON "user_agents" USING btree ("organization_id","user_id","marketplace_install_key") WHERE "user_agents"."deleted_at" IS NULL;