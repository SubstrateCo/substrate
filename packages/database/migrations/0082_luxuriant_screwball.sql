CREATE TABLE "managed_mcp_oauth_states" (
	"organization_id" text NOT NULL,
	"state_hash" text NOT NULL,
	"connection_id" text NOT NULL,
	"user_id" text NOT NULL,
	"encrypted_state" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revision" integer NOT NULL,
	"grant_version" integer NOT NULL,
	CONSTRAINT "managed_mcp_oauth_states_organization_id_state_hash_pk" PRIMARY KEY("organization_id","state_hash")
);
--> statement-breakpoint
ALTER TABLE "managed_mcp_grants" ADD COLUMN "refresh_lease_id" text;--> statement-breakpoint
ALTER TABLE "managed_mcp_grants" ADD COLUMN "refresh_lease_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "managed_mcp_oauth_states" ADD CONSTRAINT "managed_mcp_oauth_states_organization_id_connection_id_managed_mcp_connections_organization_id_id_fk" FOREIGN KEY ("organization_id","connection_id") REFERENCES "public"."managed_mcp_connections"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "managed_mcp_oauth_states" ADD CONSTRAINT "managed_mcp_oauth_states_organization_id_user_id_member_organization_id_user_id_fk" FOREIGN KEY ("organization_id","user_id") REFERENCES "public"."member"("organization_id","user_id") ON DELETE cascade ON UPDATE no action;