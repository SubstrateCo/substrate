CREATE TABLE "organization_billing" (
	"organization_id" text PRIMARY KEY NOT NULL,
	"trial_ends_at" timestamp with time zone,
	"complimentary" boolean DEFAULT false NOT NULL,
	"complimentary_until" timestamp with time zone,
	"complimentary_note" text,
	"stripe_customer_id" text,
	"stripe_subscription_id" text,
	"subscription_status" text,
	"stripe_seats" integer,
	"subscription_ended_at" timestamp with time zone,
	"current_period_end" timestamp with time zone,
	"cancel_at_period_end" boolean DEFAULT false NOT NULL,
	"ever_paid" boolean DEFAULT false NOT NULL,
	"notified_lock_at" timestamp with time zone,
	"final_warning_sent_at" timestamp with time zone,
	"deletion_lease_until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organization_billing_stripe_customer_id_unique" UNIQUE("stripe_customer_id"),
	CONSTRAINT "organization_billing_stripe_subscription_id_unique" UNIQUE("stripe_subscription_id"),
	CONSTRAINT "organization_billing_access_start" CHECK ("organization_billing"."complimentary" OR "organization_billing"."trial_ends_at" IS NOT NULL),
	CONSTRAINT "organization_billing_complimentary_fields" CHECK ("organization_billing"."complimentary" OR ("organization_billing"."complimentary_until" IS NULL AND "organization_billing"."complimentary_note" IS NULL)),
	CONSTRAINT "organization_billing_note_length" CHECK (length("organization_billing"."complimentary_note") <= 500),
	CONSTRAINT "organization_billing_subscription_customer" CHECK ("organization_billing"."stripe_subscription_id" IS NULL OR "organization_billing"."stripe_customer_id" IS NOT NULL),
	CONSTRAINT "organization_billing_final_warning_lock" CHECK ("organization_billing"."final_warning_sent_at" IS NULL OR "organization_billing"."notified_lock_at" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "organization_storage" (
	"organization_id" text PRIMARY KEY NOT NULL,
	"used_bytes" bigint NOT NULL
);
--> statement-breakpoint
ALTER TABLE "organization_billing" ADD CONSTRAINT "organization_billing_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organization_storage" ADD CONSTRAINT "organization_storage_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "actors_user_agent_idx" ON "actors" USING btree ("user_agent_id") WHERE "actors"."user_agent_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "entity_attachment_actor_idx" ON "entity_attachments" USING btree ("file_organization_id","added_by_actor_entity_id");--> statement-breakpoint
CREATE INDEX "message_attachment_actor_idx" ON "message_attachments" USING btree ("file_organization_id","added_by_actor_entity_id");--> statement-breakpoint
CREATE INDEX "messaging_participants_organization_idx" ON "messaging_participants" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "messaging_sharing_event_organization_idx" ON "messaging_sharing_events" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "messaging_sharing_event_target_idx" ON "messaging_sharing_events" USING btree ("target_organization_id");--> statement-breakpoint
CREATE INDEX "meeting_call_host_idx" ON "meeting_calls" USING btree ("host_organization_id","host_actor_entity_id");--> statement-breakpoint
CREATE INDEX "meeting_demand_source_idx" ON "meeting_demands" USING btree ("source_endpoint_id");--> statement-breakpoint
CREATE INDEX "meeting_endpoint_actor_idx" ON "meeting_endpoints" USING btree ("actor_organization_id","actor_entity_id");--> statement-breakpoint
CREATE INDEX "meeting_ring_caller_endpoint_idx" ON "meeting_rings" USING btree ("caller_endpoint_id");--> statement-breakpoint
CREATE INDEX "meeting_ring_caller_idx" ON "meeting_rings" USING btree ("caller_organization_id","caller_actor_entity_id");--> statement-breakpoint
CREATE INDEX "crm_deal_contacts_contact_idx" ON "crm_deal_contacts" USING btree ("organization_id","contact_entity_id");--> statement-breakpoint
CREATE INDEX "crm_deals_company_idx" ON "crm_deals" USING btree ("organization_id","company_entity_id") WHERE "crm_deals"."company_entity_id" IS NOT NULL;--> statement-breakpoint
-- Launch backfill, approved by the owner: every organization that exists now is complimentary.
-- Only organizations created after this migration start a trial.
INSERT INTO "organization_billing" ("organization_id", "complimentary", "complimentary_note")
SELECT "id", true, 'Existing organization at billing launch'
FROM "organization"
ON CONFLICT ("organization_id") DO NOTHING;--> statement-breakpoint
-- Each counter starts at the bytes of the organization's stored files. User-owned files
-- (avatars) have no organization and count toward no quota.
INSERT INTO "organization_storage" ("organization_id", "used_bytes")
SELECT "organization_id", sum("size")
FROM "stored_files"
WHERE "organization_id" IS NOT NULL
GROUP BY "organization_id";
