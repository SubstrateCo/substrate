CREATE TABLE "managed_mcp_assignments" (
	"organization_id" text NOT NULL,
	"connection_id" text NOT NULL,
	"user_id" text NOT NULL,
	"agent_id" uuid NOT NULL,
	"budget_day" date DEFAULT (now() at time zone 'UTC')::date NOT NULL,
	"calls_today" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "managed_mcp_assignments_organization_id_connection_id_agent_id_pk" PRIMARY KEY("organization_id","connection_id","agent_id"),
	CONSTRAINT "managed_mcp_assignment_budget" CHECK ("managed_mcp_assignments"."calls_today" >= 0 and "managed_mcp_assignments"."calls_today" <= 100)
);
--> statement-breakpoint
CREATE TABLE "managed_mcp_connections" (
	"organization_id" text NOT NULL,
	"id" text NOT NULL,
	"owner_user_id" text NOT NULL,
	"name" text NOT NULL,
	"tier" text NOT NULL,
	"endpoint" text NOT NULL,
	"auth" text NOT NULL,
	"header_name" text,
	"tools" jsonb NOT NULL,
	"oauth" jsonb,
	"encrypted_secret" text,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "managed_mcp_connections_organization_id_id_pk" PRIMARY KEY("organization_id","id"),
	CONSTRAINT "managed_mcp_revision_positive" CHECK ("managed_mcp_connections"."revision" > 0)
);
--> statement-breakpoint
CREATE TABLE "managed_mcp_grants" (
	"organization_id" text NOT NULL,
	"connection_id" text NOT NULL,
	"user_id" text NOT NULL,
	"encrypted_grant" text,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "managed_mcp_grants_organization_id_connection_id_user_id_pk" PRIMARY KEY("organization_id","connection_id","user_id"),
	CONSTRAINT "managed_mcp_grant_version_positive" CHECK ("managed_mcp_grants"."version" > 0)
);
--> statement-breakpoint
ALTER TABLE "managed_mcp_assignments" ADD CONSTRAINT "managed_mcp_assignments_organization_id_connection_id_managed_mcp_connections_organization_id_id_fk" FOREIGN KEY ("organization_id","connection_id") REFERENCES "public"."managed_mcp_connections"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "managed_mcp_assignments" ADD CONSTRAINT "managed_mcp_assignments_organization_id_user_id_member_organization_id_user_id_fk" FOREIGN KEY ("organization_id","user_id") REFERENCES "public"."member"("organization_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "managed_mcp_assignments" ADD CONSTRAINT "managed_mcp_assignments_organization_id_agent_id_actors_organization_id_user_agent_id_fk" FOREIGN KEY ("organization_id","agent_id") REFERENCES "public"."actors"("organization_id","user_agent_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "managed_mcp_assignments" ADD CONSTRAINT "managed_mcp_assignments_user_id_agent_id_user_agents_user_id_id_fk" FOREIGN KEY ("user_id","agent_id") REFERENCES "public"."user_agents"("user_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "managed_mcp_connections" ADD CONSTRAINT "managed_mcp_connections_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "managed_mcp_connections" ADD CONSTRAINT "managed_mcp_connections_organization_id_owner_user_id_member_organization_id_user_id_fk" FOREIGN KEY ("organization_id","owner_user_id") REFERENCES "public"."member"("organization_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "managed_mcp_grants" ADD CONSTRAINT "managed_mcp_grants_organization_id_connection_id_managed_mcp_connections_organization_id_id_fk" FOREIGN KEY ("organization_id","connection_id") REFERENCES "public"."managed_mcp_connections"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "managed_mcp_grants" ADD CONSTRAINT "managed_mcp_grants_organization_id_user_id_member_organization_id_user_id_fk" FOREIGN KEY ("organization_id","user_id") REFERENCES "public"."member"("organization_id","user_id") ON DELETE cascade ON UPDATE no action;