CREATE TABLE "meeting_usage_sessions" (
	"session_id" text PRIMARY KEY NOT NULL,
	"app_id" text NOT NULL,
	"organization_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "meeting_usage_sources" (
	"account_id" text NOT NULL,
	"app_id" text NOT NULL,
	"turn_key_id" text NOT NULL,
	"next_day" date NOT NULL,
	"lease_id" uuid,
	"lease_until" timestamp with time zone,
	CONSTRAINT "meeting_usage_sources_account_id_app_id_turn_key_id_pk" PRIMARY KEY("account_id","app_id","turn_key_id")
);
--> statement-breakpoint
ALTER TABLE "meeting_usage_sessions" ADD CONSTRAINT "meeting_usage_sessions_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "meeting_usage_session_app_idx" ON "meeting_usage_sessions" USING btree ("app_id","created_at");--> statement-breakpoint
CREATE INDEX "meeting_usage_session_organization_idx" ON "meeting_usage_sessions" USING btree ("organization_id");