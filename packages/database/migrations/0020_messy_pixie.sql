CREATE TABLE "connection_invitations" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" text NOT NULL,
	"inviter_id" text NOT NULL,
	"email" text NOT NULL,
	"target_organization_id" text,
	"recipient_user_id" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"delivered_at" timestamp with time zone,
	"delivery_attempts" integer DEFAULT 0 NOT NULL,
	"next_delivery_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "organization_connections" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" text NOT NULL,
	"partner_organization_id" text NOT NULL,
	"approval" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"approved_by" text,
	"disconnected_at" timestamp with time zone,
	"version" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "organization_connection_pair_unique" UNIQUE("organization_id","partner_organization_id"),
	CONSTRAINT "organization_connection_order" CHECK ("organization_connections"."organization_id" COLLATE "C" < "organization_connections"."partner_organization_id" COLLATE "C")
);
--> statement-breakpoint
ALTER TABLE "messaging_connections" ADD COLUMN "host_organization_id" text;--> statement-breakpoint
UPDATE "messaging_connections" AS sharing
SET "host_organization_id" = conversation."organization_id"
FROM "messaging_conversations" AS conversation
WHERE sharing."conversation_id" = conversation."id";--> statement-breakpoint
ALTER TABLE "messaging_connections" ALTER COLUMN "host_organization_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "messaging_connections" ADD COLUMN "connection_organization_id" text GENERATED ALWAYS AS (least(host_organization_id COLLATE "C", organization_id COLLATE "C")) STORED NOT NULL;--> statement-breakpoint
ALTER TABLE "messaging_connections" ADD COLUMN "connection_partner_organization_id" text GENERATED ALWAYS AS (greatest(host_organization_id COLLATE "C", organization_id COLLATE "C")) STORED NOT NULL;--> statement-breakpoint
ALTER TABLE "messaging_invitations" ADD COLUMN "delivery" text DEFAULT 'email' NOT NULL;--> statement-breakpoint
INSERT INTO "organization_connections" (
  "organization_id", "partner_organization_id", "approval", "created_at", "approved_by", "disconnected_at"
)
SELECT
  least(sharing."host_organization_id" COLLATE "C", sharing."organization_id" COLLATE "C"),
  greatest(sharing."host_organization_id" COLLATE "C", sharing."organization_id" COLLATE "C"),
  CASE WHEN bool_or(
    sharing."disconnected_at" IS NULL AND EXISTS (
      SELECT 1 FROM "messaging_invitations" AS invitation
      WHERE invitation."conversation_id" = sharing."conversation_id"
        AND invitation."purpose" = 'organization'
        AND invitation."status" = 'accepted'
        AND invitation."target_organization_id" = sharing."organization_id"
    )
  ) THEN 'active' ELSE 'limited' END,
  min(sharing."approved_at"),
  NULL,
  CASE WHEN bool_or(sharing."disconnected_at" IS NULL)
    THEN NULL ELSE max(sharing."disconnected_at") END
FROM "messaging_connections" AS sharing
GROUP BY
  least(sharing."host_organization_id" COLLATE "C", sharing."organization_id" COLLATE "C"),
  greatest(sharing."host_organization_id" COLLATE "C", sharing."organization_id" COLLATE "C");--> statement-breakpoint
ALTER TABLE "connection_invitations" ADD CONSTRAINT "connection_invitations_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connection_invitations" ADD CONSTRAINT "connection_invitations_inviter_id_user_id_fk" FOREIGN KEY ("inviter_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connection_invitations" ADD CONSTRAINT "connection_invitations_target_organization_id_organization_id_fk" FOREIGN KEY ("target_organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connection_invitations" ADD CONSTRAINT "connection_invitations_recipient_user_id_user_id_fk" FOREIGN KEY ("recipient_user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organization_connections" ADD CONSTRAINT "organization_connections_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organization_connections" ADD CONSTRAINT "organization_connections_partner_organization_id_organization_id_fk" FOREIGN KEY ("partner_organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organization_connections" ADD CONSTRAINT "organization_connections_approved_by_user_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "connection_invitation_sender_idx" ON "connection_invitations" USING btree ("organization_id","created_at");--> statement-breakpoint
CREATE INDEX "connection_invitation_email_idx" ON "connection_invitations" USING btree ("email");--> statement-breakpoint
CREATE INDEX "connection_invitation_target_idx" ON "connection_invitations" USING btree ("target_organization_id","status");--> statement-breakpoint
CREATE INDEX "connection_invitation_delivery_idx" ON "connection_invitations" USING btree ("next_delivery_at") WHERE "connection_invitations"."status" = 'pending' AND "connection_invitations"."delivered_at" IS NULL;--> statement-breakpoint
CREATE INDEX "organization_connection_partner_idx" ON "organization_connections" USING btree ("partner_organization_id");--> statement-breakpoint
ALTER TABLE "messaging_connections" ADD CONSTRAINT "messaging_connections_host_organization_id_conversation_id_messaging_conversations_organization_id_id_fk" FOREIGN KEY ("host_organization_id","conversation_id") REFERENCES "public"."messaging_conversations"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messaging_connections" ADD CONSTRAINT "messaging_connections_connection_organization_id_connection_partner_organization_id_organization_connections_organization_id_partner_organization_id_fk" FOREIGN KEY ("connection_organization_id","connection_partner_organization_id") REFERENCES "public"."organization_connections"("organization_id","partner_organization_id") ON DELETE cascade ON UPDATE no action;
