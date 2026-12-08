CREATE TABLE "apikey" (
	"id" text PRIMARY KEY NOT NULL,
	"config_id" text DEFAULT 'default' NOT NULL,
	"name" text,
	"start" text,
	"reference_id" text NOT NULL,
	"prefix" text,
	"key" text NOT NULL,
	"refill_interval" integer,
	"refill_amount" integer,
	"last_refill_at" timestamp with time zone,
	"enabled" boolean DEFAULT true,
	"rate_limit_enabled" boolean DEFAULT true,
	"rate_limit_time_window" integer,
	"rate_limit_max" integer,
	"request_count" integer DEFAULT 0,
	"remaining" integer,
	"last_request" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"permissions" text,
	"metadata" text,
	CONSTRAINT "apikey_key_unique" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE "jwks" (
	"id" text PRIMARY KEY NOT NULL,
	"public_key" text NOT NULL,
	"private_key" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone,
	"alg" text,
	"crv" text
);
--> statement-breakpoint
CREATE TABLE "oauth_access_token" (
	"id" text PRIMARY KEY NOT NULL,
	"token" text,
	"client_id" text NOT NULL,
	"session_id" text,
	"user_id" text,
	"reference_id" text,
	"authorization_code_id" text,
	"resources" text[],
	"requested_user_info_claims" text[],
	"refresh_id" text,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone,
	"revoked" timestamp with time zone,
	"confirmation" jsonb,
	"scopes" text[] NOT NULL,
	CONSTRAINT "oauth_access_token_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "oauth_client" (
	"id" text PRIMARY KEY NOT NULL,
	"client_id" text NOT NULL,
	"client_secret" text,
	"client_discovery_id" text,
	"disabled" boolean DEFAULT false,
	"skip_consent" boolean,
	"enable_end_session" boolean,
	"subject_type" text,
	"scopes" text[],
	"client_credentials_scopes" text[] DEFAULT '{}',
	"user_id" text,
	"created_at" timestamp with time zone,
	"updated_at" timestamp with time zone,
	"name" text,
	"uri" text,
	"icon" text,
	"contacts" text[],
	"tos" text,
	"policy" text,
	"software_id" text,
	"software_version" text,
	"software_statement" text,
	"redirect_uris" text[] NOT NULL,
	"post_logout_redirect_uris" text[],
	"backchannel_logout_uri" text,
	"backchannel_logout_session_required" boolean,
	"token_endpoint_auth_method" text,
	"application_type" text,
	"jwks" text,
	"jwks_uri" text,
	"grant_types" text[],
	"response_types" text[],
	"require_pkce" boolean,
	"dpop_bound_access_tokens" boolean DEFAULT false,
	"reference_id" text,
	"metadata" jsonb,
	CONSTRAINT "oauth_client_client_id_unique" UNIQUE("client_id")
);
--> statement-breakpoint
CREATE TABLE "oauth_client_assertion" (
	"id" text PRIMARY KEY NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "oauth_client_resource" (
	"id" text PRIMARY KEY NOT NULL,
	"client_id" text NOT NULL,
	"resource_id" text NOT NULL,
	"metadata" jsonb,
	"created_at" timestamp with time zone,
	CONSTRAINT "oauth_client_resource_client_resource_unique" UNIQUE("client_id","resource_id")
);
--> statement-breakpoint
CREATE TABLE "oauth_consent" (
	"id" text PRIMARY KEY NOT NULL,
	"client_id" text NOT NULL,
	"user_id" text,
	"reference_id" text,
	"resources" text[],
	"requested_user_info_claims" text[],
	"scopes" text[] NOT NULL,
	"created_at" timestamp with time zone,
	"updated_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "oauth_refresh_token" (
	"id" text PRIMARY KEY NOT NULL,
	"token" text NOT NULL,
	"client_id" text NOT NULL,
	"session_id" text,
	"user_id" text NOT NULL,
	"reference_id" text,
	"authorization_code_id" text,
	"resources" text[],
	"requested_user_info_claims" text[],
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone,
	"revoked" timestamp with time zone,
	"rotated_at" timestamp with time zone,
	"rotation_replay_response" text,
	"rotation_replay_expires_at" timestamp with time zone,
	"auth_time" timestamp with time zone,
	"confirmation" jsonb,
	"scopes" text[] NOT NULL,
	CONSTRAINT "oauth_refresh_token_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "oauth_resource" (
	"id" text PRIMARY KEY NOT NULL,
	"identifier" text NOT NULL,
	"name" text NOT NULL,
	"access_token_ttl" integer,
	"refresh_token_ttl" integer,
	"signing_algorithm" text,
	"signing_key_id" text,
	"allowed_scopes" text[],
	"custom_claims" jsonb,
	"dpop_bound_access_tokens_required" boolean DEFAULT false,
	"disabled" boolean DEFAULT false,
	"created_at" timestamp with time zone,
	"updated_at" timestamp with time zone,
	"policy_version" integer DEFAULT 1,
	"metadata" jsonb,
	CONSTRAINT "oauth_resource_identifier_unique" UNIQUE("identifier")
);
--> statement-breakpoint
CREATE TABLE "external_assistants" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" text NOT NULL,
	"organization_id" text NOT NULL,
	"provider" text NOT NULL,
	"name" text NOT NULL,
	"label" text,
	"instructions" text DEFAULT '' NOT NULL,
	"avatar_code" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"disabled_apps" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"verified_at" timestamp with time zone,
	"oauth_connected_at" timestamp with time zone,
	"api_key_id" text,
	"last_seen_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "external_assistants_owner_id_unique" UNIQUE("user_id","id"),
	CONSTRAINT "external_assistants_api_key_unique" UNIQUE("api_key_id"),
	CONSTRAINT "external_assistants_avatar_code_check" CHECK ("external_assistants"."avatar_code" ~ '^1[0-9a-z]{5}$')
);
--> statement-breakpoint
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
CREATE TABLE "external_signal_urls" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"assistant_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	"ended_reason" text,
	CONSTRAINT "external_signal_urls_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "external_signal_urls_ended_check" CHECK (("external_signal_urls"."ended_at" IS NULL) = ("external_signal_urls"."ended_reason" IS NULL))
);
--> statement-breakpoint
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
	"expires_at" timestamp with time zone,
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
CREATE TABLE "external_subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" text NOT NULL,
	"assistant_id" uuid NOT NULL,
	"scope" text NOT NULL,
	"scope_entity_id" uuid,
	"scope_conversation_id" uuid,
	"entity_types" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"groups" jsonb NOT NULL,
	"changed_fields" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"include_agents" boolean DEFAULT false NOT NULL,
	"status" text NOT NULL,
	"pause_reason" text,
	"instructions" text NOT NULL,
	"events_matched" integer DEFAULT 0 NOT NULL,
	"last_event_at" timestamp with time zone,
	"item_sequence" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "external_subscriptions_target_check" CHECK (("external_subscriptions"."scope" IN ('record', 'container')) = ("external_subscriptions"."scope_entity_id" IS NOT NULL)
        AND ("external_subscriptions"."scope" = 'conversation') = ("external_subscriptions"."scope_conversation_id" IS NOT NULL)
        AND ("external_subscriptions"."scope" = 'type') = (jsonb_array_length("external_subscriptions"."entity_types") > 0)),
	CONSTRAINT "external_subscriptions_groups_check" CHECK (jsonb_array_length("external_subscriptions"."groups") > 0),
	CONSTRAINT "external_subscriptions_pause_check" CHECK (("external_subscriptions"."status" = 'paused') = ("external_subscriptions"."pause_reason" IS NOT NULL)),
	CONSTRAINT "external_subscriptions_counts_check" CHECK ("external_subscriptions"."events_matched" >= 0 AND "external_subscriptions"."item_sequence" >= 0)
);
--> statement-breakpoint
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
ALTER TABLE "actors" ADD COLUMN "external_assistant_id" uuid;--> statement-breakpoint
ALTER TABLE "actors" ADD CONSTRAINT "actors_organization_external_assistant_unique" UNIQUE("organization_id","external_assistant_id");--> statement-breakpoint
ALTER TABLE "oauth_access_token" ADD CONSTRAINT "oauth_access_token_client_id_oauth_client_client_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."oauth_client"("client_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "oauth_access_token" ADD CONSTRAINT "oauth_access_token_session_id_session_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."session"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "oauth_access_token" ADD CONSTRAINT "oauth_access_token_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "oauth_access_token" ADD CONSTRAINT "oauth_access_token_refresh_id_oauth_refresh_token_id_fk" FOREIGN KEY ("refresh_id") REFERENCES "public"."oauth_refresh_token"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "oauth_client" ADD CONSTRAINT "oauth_client_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "oauth_client_resource" ADD CONSTRAINT "oauth_client_resource_client_id_oauth_client_client_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."oauth_client"("client_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "oauth_client_resource" ADD CONSTRAINT "oauth_client_resource_resource_id_oauth_resource_identifier_fk" FOREIGN KEY ("resource_id") REFERENCES "public"."oauth_resource"("identifier") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "oauth_consent" ADD CONSTRAINT "oauth_consent_client_id_oauth_client_client_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."oauth_client"("client_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "oauth_consent" ADD CONSTRAINT "oauth_consent_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "oauth_refresh_token" ADD CONSTRAINT "oauth_refresh_token_client_id_oauth_client_client_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."oauth_client"("client_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "oauth_refresh_token" ADD CONSTRAINT "oauth_refresh_token_session_id_session_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."session"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "oauth_refresh_token" ADD CONSTRAINT "oauth_refresh_token_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_assistants" ADD CONSTRAINT "external_assistants_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_assistants" ADD CONSTRAINT "external_assistants_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_assistants" ADD CONSTRAINT "external_assistants_api_key_id_apikey_id_fk" FOREIGN KEY ("api_key_id") REFERENCES "public"."apikey"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_inbox_items" ADD CONSTRAINT "external_inbox_items_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_inbox_items" ADD CONSTRAINT "external_inbox_items_assistant_id_external_assistants_id_fk" FOREIGN KEY ("assistant_id") REFERENCES "public"."external_assistants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_signal_urls" ADD CONSTRAINT "external_signal_urls_assistant_id_external_assistants_id_fk" FOREIGN KEY ("assistant_id") REFERENCES "public"."external_assistants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_wake_channels" ADD CONSTRAINT "external_wake_channels_assistant_id_external_assistants_id_fk" FOREIGN KEY ("assistant_id") REFERENCES "public"."external_assistants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_wake_deliveries" ADD CONSTRAINT "external_wake_deliveries_channel_id_external_wake_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."external_wake_channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_wake_deliveries" ADD CONSTRAINT "external_wake_deliveries_item_id_external_inbox_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."external_inbox_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_subscriptions" ADD CONSTRAINT "external_subscriptions_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_subscriptions" ADD CONSTRAINT "external_subscriptions_assistant_id_external_assistants_id_fk" FOREIGN KEY ("assistant_id") REFERENCES "public"."external_assistants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_subscriptions" ADD CONSTRAINT "external_subscriptions_actor_fk" FOREIGN KEY ("organization_id","assistant_id") REFERENCES "public"."actors"("organization_id","external_assistant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_subscriptions" ADD CONSTRAINT "external_subscriptions_scope_entity_fk" FOREIGN KEY ("organization_id","scope_entity_id") REFERENCES "public"."entities"("organization_id","entity_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_subscriptions" ADD CONSTRAINT "external_subscriptions_scope_conversation_fk" FOREIGN KEY ("organization_id","scope_conversation_id") REFERENCES "public"."messaging_conversations"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_requests" ADD CONSTRAINT "external_requests_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_requests" ADD CONSTRAINT "external_requests_conversation_id_messaging_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."messaging_conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_requests" ADD CONSTRAINT "external_requests_source_item_id_external_inbox_items_id_fk" FOREIGN KEY ("source_item_id") REFERENCES "public"."external_inbox_items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_requests" ADD CONSTRAINT "external_requests_assistant_fk" FOREIGN KEY ("owner_user_id","assistant_id") REFERENCES "public"."external_assistants"("user_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_requests" ADD CONSTRAINT "external_requests_anchor_fk" FOREIGN KEY ("conversation_id","anchor_message_id") REFERENCES "public"."messaging_messages"("conversation_id","id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "external_requests" ADD CONSTRAINT "external_requests_thread_fk" FOREIGN KEY ("conversation_id","thread_id") REFERENCES "public"."messaging_messages"("conversation_id","id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "apikey_reference_idx" ON "apikey" USING btree ("reference_id");--> statement-breakpoint
CREATE INDEX "oauth_access_token_refresh_idx" ON "oauth_access_token" USING btree ("refresh_id");--> statement-breakpoint
CREATE INDEX "oauth_access_token_session_idx" ON "oauth_access_token" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "oauth_consent_user_client_idx" ON "oauth_consent" USING btree ("user_id","client_id");--> statement-breakpoint
CREATE INDEX "oauth_refresh_token_user_client_idx" ON "oauth_refresh_token" USING btree ("user_id","client_id");--> statement-breakpoint
CREATE INDEX "oauth_refresh_token_session_idx" ON "oauth_refresh_token" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "external_inbox_items_assistant_idx" ON "external_inbox_items" USING btree ("assistant_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "external_signal_urls_live_unique" ON "external_signal_urls" USING btree ("assistant_id") WHERE "external_signal_urls"."ended_at" IS NULL;--> statement-breakpoint
CREATE INDEX "external_signal_urls_assistant_idx" ON "external_signal_urls" USING btree ("assistant_id","ended_at");--> statement-breakpoint
CREATE INDEX "external_wake_channels_assistant_idx" ON "external_wake_channels" USING btree ("assistant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "external_wake_channels_webhook_unique" ON "external_wake_channels" USING btree ("assistant_id") WHERE "external_wake_channels"."kind" = 'webhook';--> statement-breakpoint
CREATE INDEX "external_wake_deliveries_due_idx" ON "external_wake_deliveries" USING btree ("due_at");--> statement-breakpoint
CREATE UNIQUE INDEX "external_subscriptions_target_unique" ON "external_subscriptions" USING btree ("assistant_id","scope","scope_entity_id") WHERE "external_subscriptions"."scope_entity_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "external_subscriptions_conversation_unique" ON "external_subscriptions" USING btree ("assistant_id","scope_conversation_id") WHERE "external_subscriptions"."scope_conversation_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "external_subscriptions_scope_conversation_idx" ON "external_subscriptions" USING btree ("scope_conversation_id") WHERE "external_subscriptions"."scope_conversation_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "external_subscriptions_scope_entity_idx" ON "external_subscriptions" USING btree ("organization_id","scope_entity_id") WHERE "external_subscriptions"."scope_entity_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "external_subscriptions_type_idx" ON "external_subscriptions" USING btree ("organization_id") WHERE "external_subscriptions"."scope" = 'type';--> statement-breakpoint
CREATE INDEX "external_subscriptions_assistant_idx" ON "external_subscriptions" USING btree ("assistant_id","created_at");--> statement-breakpoint
CREATE INDEX "external_requests_owner_idx" ON "external_requests" USING btree ("owner_user_id","organization_id","status","created_at");--> statement-breakpoint
CREATE INDEX "external_requests_assistant_idx" ON "external_requests" USING btree ("assistant_id","status");--> statement-breakpoint
CREATE INDEX "external_requests_conversation_idx" ON "external_requests" USING btree ("conversation_id","created_at");--> statement-breakpoint
CREATE INDEX "external_requests_anchor_idx" ON "external_requests" USING btree ("anchor_message_id") WHERE "external_requests"."anchor_message_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "external_requests_thread_idx" ON "external_requests" USING btree ("thread_id") WHERE "external_requests"."thread_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "actors" ADD CONSTRAINT "actors_external_assistant_id_external_assistants_id_fk" FOREIGN KEY ("external_assistant_id") REFERENCES "public"."external_assistants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "actors" ADD CONSTRAINT "actors_external_assistant_type_check" CHECK ("actors"."external_assistant_id" IS NULL OR "actors"."type" = 'agent');--> statement-breakpoint
ALTER TABLE "actors" ADD CONSTRAINT "actors_agent_identity_check" CHECK ("actors"."user_agent_id" IS NULL OR "actors"."external_assistant_id" IS NULL);