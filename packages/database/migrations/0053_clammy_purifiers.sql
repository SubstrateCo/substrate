CREATE TABLE "external_wake_channels" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"assistant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"url" text NOT NULL,
	"secret_ciphertext" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	"ended_reason" text,
	"verified_at" timestamp with time zone,
	"last_delivery_at" timestamp with time zone,
	"last_status" text,
	"refusals" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "external_wake_channels_url_check" CHECK (length("external_wake_channels"."url") BETWEEN 1 AND 2048),
	CONSTRAINT "external_wake_channels_secret_check" CHECK (length("external_wake_channels"."secret_ciphertext") BETWEEN 1 AND 4096),
	CONSTRAINT "external_wake_channels_ended_check" CHECK (("external_wake_channels"."ended_at" IS NULL) = ("external_wake_channels"."ended_reason" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "external_wake_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"channel_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"due_at" timestamp with time zone DEFAULT now() NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "external_wake_deliveries_channel_item_unique" UNIQUE("channel_id","item_id")
);
--> statement-breakpoint
ALTER TABLE "external_wake_channels" ADD CONSTRAINT "external_wake_channels_assistant_id_external_assistants_id_fk" FOREIGN KEY ("assistant_id") REFERENCES "public"."external_assistants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_wake_deliveries" ADD CONSTRAINT "external_wake_deliveries_channel_id_external_wake_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."external_wake_channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_wake_deliveries" ADD CONSTRAINT "external_wake_deliveries_item_id_external_inbox_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."external_inbox_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "external_wake_channels_assistant_idx" ON "external_wake_channels" USING btree ("assistant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "external_wake_channels_webhook_unique" ON "external_wake_channels" USING btree ("assistant_id") WHERE "external_wake_channels"."kind" = 'webhook';--> statement-breakpoint
CREATE INDEX "external_wake_deliveries_due_idx" ON "external_wake_deliveries" USING btree ("due_at");