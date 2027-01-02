CREATE TABLE "messaging_read_exceptions" (
	"organization_id" text NOT NULL,
	"actor_entity_id" uuid NOT NULL,
	"message_id" uuid NOT NULL,
	"unread" boolean NOT NULL,
	CONSTRAINT "messaging_read_exceptions_actor_entity_id_message_id_pk" PRIMARY KEY("actor_entity_id","message_id")
);
--> statement-breakpoint
ALTER TABLE "messaging_read_exceptions" ADD CONSTRAINT "messaging_read_exceptions_message_id_messaging_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messaging_messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messaging_read_exceptions" ADD CONSTRAINT "messaging_read_exceptions_actor_fk" FOREIGN KEY ("organization_id","actor_entity_id") REFERENCES "public"."actors"("organization_id","entity_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "messaging_read_exceptions_message_idx" ON "messaging_read_exceptions" USING btree ("message_id");