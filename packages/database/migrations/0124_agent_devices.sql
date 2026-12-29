CREATE TABLE "device_pairing_requests" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_code" text NOT NULL,
	"device_code_hash" text NOT NULL,
	"descriptor" jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"user_id" text,
	"device_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	CONSTRAINT "device_pairing_requests_user_code_unique" UNIQUE("user_code"),
	CONSTRAINT "device_pairing_requests_device_code_hash_unique" UNIQUE("device_code_hash")
);
--> statement-breakpoint
CREATE TABLE "device_credentials" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"device_id" uuid NOT NULL,
	"family_id" uuid NOT NULL,
	"access_token_hash" text NOT NULL,
	"refresh_token_hash" text NOT NULL,
	"access_expires_at" timestamp with time zone NOT NULL,
	"refresh_expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"rotated_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "device_credentials_access_token_hash_unique" UNIQUE("access_token_hash"),
	CONSTRAINT "device_credentials_refresh_token_hash_unique" UNIQUE("refresh_token_hash")
);
--> statement-breakpoint
CREATE TABLE "device_organization_grants" (
	"organization_id" text NOT NULL,
	"device_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	CONSTRAINT "device_organization_grants_organization_id_device_id_pk" PRIMARY KEY("organization_id","device_id")
);
--> statement-breakpoint
ALTER TABLE "desktop_devices" ADD COLUMN "custom_name" text;--> statement-breakpoint
ALTER TABLE "desktop_devices" ADD COLUMN "device_kind" text DEFAULT 'desktop_bundled' NOT NULL;--> statement-breakpoint
ALTER TABLE "desktop_devices" ADD COLUMN "revoked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "desktop_devices" ADD COLUMN "protocol_version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "desktop_devices" ADD COLUMN "runtime_version" text;--> statement-breakpoint
ALTER TABLE "desktop_devices" ADD COLUMN "runtime_epoch" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "desktop_devices" ADD COLUMN "public_key_thumbprint" text;--> statement-breakpoint
ALTER TABLE "desktop_devices" ADD COLUMN "capabilities" jsonb DEFAULT '{"harnesses":[],"interfacePreview":false,"filesystemBrowse":false}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "desktop_devices" ADD COLUMN "direct_endpoints" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "desktop_devices" ADD COLUMN "endpoints_observed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "device_pairing_requests" ADD CONSTRAINT "device_pairing_requests_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_pairing_requests" ADD CONSTRAINT "device_pairing_requests_device_id_desktop_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."desktop_devices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_credentials" ADD CONSTRAINT "device_credentials_device_id_desktop_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."desktop_devices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_organization_grants" ADD CONSTRAINT "device_organization_grants_organization_id_user_id_member_organization_id_user_id_fk" FOREIGN KEY ("organization_id","user_id") REFERENCES "public"."member"("organization_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_organization_grants" ADD CONSTRAINT "device_organization_grants_user_id_device_id_desktop_devices_user_id_id_fk" FOREIGN KEY ("user_id","device_id") REFERENCES "public"."desktop_devices"("user_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "device_credentials_device_idx" ON "device_credentials" USING btree ("device_id");--> statement-breakpoint
CREATE INDEX "device_credentials_family_idx" ON "device_credentials" USING btree ("family_id");--> statement-breakpoint
CREATE INDEX "device_organization_grants_device_idx" ON "device_organization_grants" USING btree ("device_id");--> statement-breakpoint
ALTER TABLE "desktop_devices" ADD CONSTRAINT "desktop_devices_custom_name_check" CHECK ("desktop_devices"."custom_name" is null or length(trim("desktop_devices"."custom_name")) BETWEEN 1 AND 200);--> statement-breakpoint
DO $$
DECLARE
  recipient name := public.workspace_runtime_role();
BEGIN
  IF recipient IS NULL THEN RETURN; END IF;
  EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE public.device_pairing_requests, public.device_credentials TO %I', recipient);
  EXECUTE format('GRANT SELECT, INSERT, DELETE ON TABLE public.device_organization_grants TO %I', recipient);
END
$$;