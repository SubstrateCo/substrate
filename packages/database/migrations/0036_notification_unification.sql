CREATE TABLE "agent_pushes" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" text NOT NULL,
	"user_id" text NOT NULL,
	"key" text NOT NULL,
	"push_due_at" timestamp with time zone,
	"push_attempts" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_pushes_user_key_unique" UNIQUE("user_id","key"),
	CONSTRAINT "agent_pushes_key_check" CHECK (length("agent_pushes"."key") BETWEEN 1 AND 200)
);
--> statement-breakpoint
CREATE TABLE "messaging_thread_followers" (
	"conversation_id" uuid NOT NULL,
	"thread_id" uuid NOT NULL,
	"organization_id" text NOT NULL,
	"actor_entity_id" uuid NOT NULL,
	"following" boolean NOT NULL,
	CONSTRAINT "messaging_thread_followers_thread_id_actor_entity_id_pk" PRIMARY KEY("thread_id","actor_entity_id")
);
--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD COLUMN "time_zone" text;--> statement-breakpoint
ALTER TABLE "agent_pushes" ADD CONSTRAINT "agent_pushes_organization_id_user_id_member_organization_id_user_id_fk" FOREIGN KEY ("organization_id","user_id") REFERENCES "public"."member"("organization_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messaging_thread_followers" ADD CONSTRAINT "messaging_thread_followers_thread_fk" FOREIGN KEY ("conversation_id","thread_id") REFERENCES "public"."messaging_messages"("conversation_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messaging_thread_followers" ADD CONSTRAINT "messaging_thread_followers_actor_fk" FOREIGN KEY ("organization_id","actor_entity_id") REFERENCES "public"."actors"("organization_id","entity_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_push_due_idx" ON "agent_pushes" USING btree ("push_due_at") WHERE "agent_pushes"."push_due_at" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_time_zone_check" CHECK ("notification_preferences"."time_zone" IS NULL OR length("notification_preferences"."time_zone") BETWEEN 1 AND 100);