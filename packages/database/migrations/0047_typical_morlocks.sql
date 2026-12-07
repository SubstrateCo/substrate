CREATE TABLE "external_assistants" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" text NOT NULL,
	"organization_id" text NOT NULL,
	"provider" text NOT NULL,
	"name" text NOT NULL,
	"label" text,
	"instructions" text DEFAULT '' NOT NULL,
	"avatar_code" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"disabled_apps" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"verified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "external_assistants_owner_id_unique" UNIQUE("user_id","id"),
	CONSTRAINT "external_assistants_avatar_code_check" CHECK ("external_assistants"."avatar_code" ~ '^1[0-9a-z]{5}$')
);
--> statement-breakpoint
CREATE TABLE "external_assistant_credentials" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"assistant_id" uuid NOT NULL,
	"key_hash" text NOT NULL,
	"key_prefix" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	"last_used_at" timestamp with time zone,
	CONSTRAINT "external_assistant_credentials_key_hash_unique" UNIQUE("key_hash")
);
--> statement-breakpoint
ALTER TABLE "actors" ADD COLUMN "external_assistant_id" uuid;--> statement-breakpoint
ALTER TABLE "external_assistants" ADD CONSTRAINT "external_assistants_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_assistants" ADD CONSTRAINT "external_assistants_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_assistant_credentials" ADD CONSTRAINT "external_assistant_credentials_assistant_id_external_assistants_id_fk" FOREIGN KEY ("assistant_id") REFERENCES "public"."external_assistants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "external_assistant_credentials_live_unique" ON "external_assistant_credentials" USING btree ("assistant_id") WHERE "external_assistant_credentials"."revoked_at" IS NULL;--> statement-breakpoint
ALTER TABLE "actors" ADD CONSTRAINT "actors_external_assistant_id_external_assistants_id_fk" FOREIGN KEY ("external_assistant_id") REFERENCES "public"."external_assistants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "actors" ADD CONSTRAINT "actors_organization_external_assistant_unique" UNIQUE("organization_id","external_assistant_id");--> statement-breakpoint
ALTER TABLE "actors" ADD CONSTRAINT "actors_external_assistant_type_check" CHECK ("actors"."external_assistant_id" IS NULL OR "actors"."type" = 'agent');--> statement-breakpoint
ALTER TABLE "actors" ADD CONSTRAINT "actors_agent_identity_check" CHECK ("actors"."user_agent_id" IS NULL OR "actors"."external_assistant_id" IS NULL);