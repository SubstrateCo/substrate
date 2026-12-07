CREATE TABLE "external_inbox_items" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" text NOT NULL,
	"assistant_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"source_ref" jsonb NOT NULL,
	"dedupe_key" text NOT NULL,
	"state" text DEFAULT 'unhandled' NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"handled_at" timestamp with time zone,
	CONSTRAINT "external_inbox_items_dedupe_unique" UNIQUE("assistant_id","dedupe_key")
);
--> statement-breakpoint
ALTER TABLE "external_inbox_items" ADD CONSTRAINT "external_inbox_items_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_inbox_items" ADD CONSTRAINT "external_inbox_items_assistant_id_external_assistants_id_fk" FOREIGN KEY ("assistant_id") REFERENCES "public"."external_assistants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "external_inbox_items_assistant_idx" ON "external_inbox_items" USING btree ("assistant_id","id");