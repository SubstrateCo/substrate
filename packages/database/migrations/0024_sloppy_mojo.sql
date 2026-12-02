CREATE TABLE "presence_account_preferences" (
	"user_id" text PRIMARY KEY NOT NULL,
	"mode" text DEFAULT 'automatic' NOT NULL,
	"expires_at" timestamp with time zone,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "presence_expiration_mode_check" CHECK ("presence_account_preferences"."expires_at" IS NULL OR "presence_account_preferences"."mode" = 'away')
);
--> statement-breakpoint
CREATE TABLE "presence_preferences" (
	"organization_id" text NOT NULL,
	"user_id" text NOT NULL,
	"sharing" boolean DEFAULT true NOT NULL,
	"partner_sharing" boolean DEFAULT true NOT NULL,
	CONSTRAINT "presence_preferences_organization_id_user_id_pk" PRIMARY KEY("organization_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "presence_account_preferences" ADD CONSTRAINT "presence_account_preferences_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "presence_preferences" ADD CONSTRAINT "presence_preferences_organization_id_user_id_member_organization_id_user_id_fk" FOREIGN KEY ("organization_id","user_id") REFERENCES "public"."member"("organization_id","user_id") ON DELETE cascade ON UPDATE no action;