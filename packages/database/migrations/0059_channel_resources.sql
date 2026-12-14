-- Commit the enum value before generated columns and the channel backfill use it.
COMMIT;--> statement-breakpoint
ALTER TYPE "public"."entity_type" ADD VALUE IF NOT EXISTS 'channel';--> statement-breakpoint
BEGIN;--> statement-breakpoint
CREATE TABLE "messaging_channels" (
	"entity_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"entity_type" "entity_type" GENERATED ALWAYS AS ('channel'::entity_type) STORED NOT NULL,
	CONSTRAINT "messaging_channels_organization_entity_unique" UNIQUE("organization_id","entity_id")
);
--> statement-breakpoint
ALTER TABLE "messaging_conversations" DROP CONSTRAINT "messaging_channel_name_check";--> statement-breakpoint
ALTER TABLE "messaging_conversations" ADD COLUMN "channel_entity_id" uuid;--> statement-breakpoint
INSERT INTO "entities" ("entity_id", "organization_id", "entity_type", "access_entity_id", "title", "created_by_actor_entity_id", "created_at", "updated_at")
SELECT c.id, c.organization_id, 'channel', c.id, c.name, a.entity_id, c.created_at, c.created_at
FROM "messaging_conversations" c
LEFT JOIN "actors" a ON a.organization_id = c.organization_id AND a.user_id = c.created_by AND a.type = 'human'
WHERE c.kind = 'channel';--> statement-breakpoint
INSERT INTO "messaging_channels" ("organization_id", "entity_id")
SELECT organization_id, id FROM "messaging_conversations" WHERE kind = 'channel';--> statement-breakpoint
INSERT INTO "entity_grants" ("organization_id", "entity_id", "actor_entity_id", "level")
SELECT organization_id, entity_id, created_by_actor_entity_id, 'owner' FROM "entities"
WHERE entity_type = 'channel' AND created_by_actor_entity_id IS NOT NULL;--> statement-breakpoint
UPDATE "messaging_conversations" SET channel_entity_id = id, name = NULL WHERE kind = 'channel';--> statement-breakpoint
ALTER TABLE "messaging_channels" ADD CONSTRAINT "messaging_channels_organization_id_entity_id_entity_type_entities_organization_id_entity_id_entity_type_fk" FOREIGN KEY ("organization_id","entity_id","entity_type") REFERENCES "public"."entities"("organization_id","entity_id","entity_type") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messaging_conversations" ADD CONSTRAINT "messaging_conversation_channel_fk" FOREIGN KEY ("organization_id","channel_entity_id") REFERENCES "public"."messaging_channels"("organization_id","entity_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messaging_conversations" ADD CONSTRAINT "messaging_conversation_channel_check" CHECK (("messaging_conversations"."channel_entity_id" IS NOT NULL) = ("messaging_conversations"."kind" = 'channel') AND ("messaging_conversations"."channel_entity_id" IS NULL OR "messaging_conversations"."channel_entity_id" = "messaging_conversations"."id"));--> statement-breakpoint
ALTER TABLE "messaging_conversations" ADD CONSTRAINT "messaging_channel_name_check" CHECK ("messaging_conversations"."kind" <> 'channel' OR "messaging_conversations"."name" IS NULL);
