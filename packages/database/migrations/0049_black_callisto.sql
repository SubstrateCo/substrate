CREATE TABLE "external_signal_urls" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"assistant_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	"ended_reason" text,
	CONSTRAINT "external_signal_urls_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "external_signal_urls_ended_check" CHECK (("external_signal_urls"."ended_at" IS NULL) = ("external_signal_urls"."ended_reason" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "external_signal_urls" ADD CONSTRAINT "external_signal_urls_assistant_id_external_assistants_id_fk" FOREIGN KEY ("assistant_id") REFERENCES "public"."external_assistants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "external_signal_urls_live_unique" ON "external_signal_urls" USING btree ("assistant_id") WHERE "external_signal_urls"."ended_at" IS NULL;--> statement-breakpoint
CREATE INDEX "external_signal_urls_assistant_idx" ON "external_signal_urls" USING btree ("assistant_id","ended_at");