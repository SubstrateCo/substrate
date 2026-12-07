CREATE TABLE "external_requests" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" text NOT NULL,
	"assistant_id" uuid NOT NULL,
	"owner_user_id" text NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"payload" jsonb NOT NULL,
	"proposed_action" jsonb,
	"action_hash" text,
	"target_basis" jsonb,
	"conversation_id" uuid,
	"thread_id" uuid,
	"anchor_message_id" uuid,
	"source_item_id" uuid,
	"response" jsonb,
	"outcome" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "external_requests_proposal_check" CHECK (("external_requests"."kind" = 'proposal') = ("external_requests"."proposed_action" IS NOT NULL AND "external_requests"."action_hash" IS NOT NULL AND "external_requests"."target_basis" IS NOT NULL)),
	CONSTRAINT "external_requests_place_check" CHECK ("external_requests"."conversation_id" IS NOT NULL OR ("external_requests"."anchor_message_id" IS NULL AND "external_requests"."thread_id" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "external_requests" ADD CONSTRAINT "external_requests_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_requests" ADD CONSTRAINT "external_requests_conversation_id_messaging_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."messaging_conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_requests" ADD CONSTRAINT "external_requests_source_item_id_external_inbox_items_id_fk" FOREIGN KEY ("source_item_id") REFERENCES "public"."external_inbox_items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_requests" ADD CONSTRAINT "external_requests_assistant_fk" FOREIGN KEY ("owner_user_id","assistant_id") REFERENCES "public"."external_assistants"("user_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_requests" ADD CONSTRAINT "external_requests_anchor_fk" FOREIGN KEY ("conversation_id","anchor_message_id") REFERENCES "public"."messaging_messages"("conversation_id","id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "external_requests" ADD CONSTRAINT "external_requests_thread_fk" FOREIGN KEY ("conversation_id","thread_id") REFERENCES "public"."messaging_messages"("conversation_id","id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "external_requests_owner_idx" ON "external_requests" USING btree ("owner_user_id","organization_id","status","created_at");--> statement-breakpoint
CREATE INDEX "external_requests_assistant_idx" ON "external_requests" USING btree ("assistant_id","status");--> statement-breakpoint
CREATE INDEX "external_requests_conversation_idx" ON "external_requests" USING btree ("conversation_id","created_at");--> statement-breakpoint
CREATE INDEX "external_requests_anchor_idx" ON "external_requests" USING btree ("anchor_message_id") WHERE "external_requests"."anchor_message_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "external_requests_thread_idx" ON "external_requests" USING btree ("thread_id") WHERE "external_requests"."thread_id" IS NOT NULL;