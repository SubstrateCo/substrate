ALTER TABLE "external_assistant_credentials" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE "external_assistant_credentials" CASCADE;--> statement-breakpoint
ALTER TABLE "external_assistants" ADD COLUMN "api_key_id" text;--> statement-breakpoint
ALTER TABLE "external_assistants" ADD COLUMN "last_seen_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "external_assistants" ADD CONSTRAINT "external_assistants_api_key_id_apikey_id_fk" FOREIGN KEY ("api_key_id") REFERENCES "public"."apikey"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_assistants" ADD CONSTRAINT "external_assistants_api_key_unique" UNIQUE("api_key_id");