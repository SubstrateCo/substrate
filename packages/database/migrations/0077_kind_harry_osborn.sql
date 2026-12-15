CREATE TABLE "access_requests" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" text NOT NULL,
	"resource_entity_id" uuid NOT NULL,
	"requester_actor_entity_id" uuid NOT NULL,
	"level" "permission_level" NOT NULL,
	"reason" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"decided_by_actor_entity_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "access_requests" ADD CONSTRAINT "access_requests_organization_id_resource_entity_id_entities_organization_id_entity_id_fk" FOREIGN KEY ("organization_id","resource_entity_id") REFERENCES "public"."entities"("organization_id","entity_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access_requests" ADD CONSTRAINT "access_requests_organization_id_requester_actor_entity_id_actors_organization_id_entity_id_fk" FOREIGN KEY ("organization_id","requester_actor_entity_id") REFERENCES "public"."actors"("organization_id","entity_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access_requests" ADD CONSTRAINT "access_requests_organization_id_decided_by_actor_entity_id_actors_organization_id_entity_id_fk" FOREIGN KEY ("organization_id","decided_by_actor_entity_id") REFERENCES "public"."actors"("organization_id","entity_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "access_requests_pending_unique" ON "access_requests" USING btree ("organization_id","resource_entity_id","requester_actor_entity_id") WHERE "access_requests"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "access_requests_resource_idx" ON "access_requests" USING btree ("organization_id","resource_entity_id");