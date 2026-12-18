ALTER TABLE "notifications" ADD COLUMN "reaction_actor_organization_id" text;--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "reaction_actor_entity_id" uuid;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_reaction_actor_organization_id_reaction_actor_entity_id_actors_organization_id_entity_id_fk" FOREIGN KEY ("reaction_actor_organization_id","reaction_actor_entity_id") REFERENCES "public"."actors"("organization_id","entity_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notification_reaction_actor_check" CHECK (("notifications"."kind" = 'reaction') =
        ("notifications"."reaction_actor_organization_id" IS NOT NULL AND "notifications"."reaction_actor_entity_id" IS NOT NULL)
        AND ("notifications"."reaction_actor_organization_id" IS NULL) = ("notifications"."reaction_actor_entity_id" IS NULL));