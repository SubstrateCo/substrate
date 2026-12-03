CREATE TABLE "meeting_calls" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" text NOT NULL,
	"conversation_id" uuid,
	"host_actor_entity_id" uuid NOT NULL,
	"host_organization_id" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	"version" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "meeting_call_organization_unique" UNIQUE("organization_id","id")
);
--> statement-breakpoint
CREATE TABLE "meeting_channels" (
	"conversation_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	CONSTRAINT "meeting_channel_organization_unique" UNIQUE("organization_id","conversation_id")
);
--> statement-breakpoint
CREATE TABLE "meeting_connections" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" text NOT NULL,
	"endpoint_id" uuid NOT NULL,
	"direction" text NOT NULL,
	"provider_session_id" text,
	"operation_id" uuid,
	"operation_until" timestamp with time zone,
	"needs_answer" boolean DEFAULT false NOT NULL,
	"retired_at" timestamp with time zone,
	"cleanup_at" timestamp with time zone,
	CONSTRAINT "meeting_connection_organization_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "meeting_connection_endpoint_unique" UNIQUE("organization_id","endpoint_id","id")
);
--> statement-breakpoint
CREATE TABLE "meeting_demands" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" text NOT NULL,
	"receiver_endpoint_id" uuid NOT NULL,
	"source_endpoint_id" uuid NOT NULL,
	"kind" text NOT NULL,
	CONSTRAINT "meeting_demand_unique" UNIQUE("receiver_endpoint_id","source_endpoint_id","kind")
);
--> statement-breakpoint
CREATE TABLE "meeting_endpoints" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" text NOT NULL,
	"call_id" uuid NOT NULL,
	"actor_organization_id" text NOT NULL,
	"actor_entity_id" uuid NOT NULL,
	"heartbeat_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	"removed" boolean DEFAULT false NOT NULL,
	"receive_audio" boolean DEFAULT false NOT NULL,
	"receive_video" boolean DEFAULT false NOT NULL,
	"receive_screen" boolean DEFAULT false NOT NULL,
	"turn_username" text,
	CONSTRAINT "meeting_endpoint_organization_unique" UNIQUE("organization_id","id")
);
--> statement-breakpoint
CREATE TABLE "meeting_tracks" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" text NOT NULL,
	"endpoint_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"source_track_id" uuid,
	"kind" text NOT NULL,
	"mid" text,
	"state" text DEFAULT 'pending' NOT NULL,
	CONSTRAINT "meeting_track_organization_unique" UNIQUE("organization_id","id")
);
--> statement-breakpoint
CREATE TABLE "meeting_rings" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" text NOT NULL,
	"call_id" uuid NOT NULL,
	"caller_endpoint_id" uuid NOT NULL,
	"caller_organization_id" text NOT NULL,
	"caller_actor_entity_id" uuid NOT NULL,
	"target_organization_id" text NOT NULL,
	"target_actor_entity_id" uuid NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"resolved_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "meeting_calls" ADD CONSTRAINT "meeting_calls_organization_id_conversation_id_meeting_channels_organization_id_conversation_id_fk" FOREIGN KEY ("organization_id","conversation_id") REFERENCES "public"."meeting_channels"("organization_id","conversation_id") ON DELETE SET NULL ("conversation_id") ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_calls" ADD CONSTRAINT "meeting_calls_host_organization_id_host_actor_entity_id_actors_organization_id_entity_id_fk" FOREIGN KEY ("host_organization_id","host_actor_entity_id") REFERENCES "public"."actors"("organization_id","entity_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_channels" ADD CONSTRAINT "meeting_channels_organization_id_conversation_id_messaging_conversations_organization_id_id_fk" FOREIGN KEY ("organization_id","conversation_id") REFERENCES "public"."messaging_conversations"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_connections" ADD CONSTRAINT "meeting_connections_organization_id_endpoint_id_meeting_endpoints_organization_id_id_fk" FOREIGN KEY ("organization_id","endpoint_id") REFERENCES "public"."meeting_endpoints"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_demands" ADD CONSTRAINT "meeting_demands_organization_id_receiver_endpoint_id_meeting_endpoints_organization_id_id_fk" FOREIGN KEY ("organization_id","receiver_endpoint_id") REFERENCES "public"."meeting_endpoints"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_demands" ADD CONSTRAINT "meeting_demands_organization_id_source_endpoint_id_meeting_endpoints_organization_id_id_fk" FOREIGN KEY ("organization_id","source_endpoint_id") REFERENCES "public"."meeting_endpoints"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_endpoints" ADD CONSTRAINT "meeting_endpoints_organization_id_call_id_meeting_calls_organization_id_id_fk" FOREIGN KEY ("organization_id","call_id") REFERENCES "public"."meeting_calls"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_endpoints" ADD CONSTRAINT "meeting_endpoints_actor_organization_id_actor_entity_id_actors_organization_id_entity_id_fk" FOREIGN KEY ("actor_organization_id","actor_entity_id") REFERENCES "public"."actors"("organization_id","entity_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_tracks" ADD CONSTRAINT "meeting_tracks_organization_id_endpoint_id_meeting_endpoints_organization_id_id_fk" FOREIGN KEY ("organization_id","endpoint_id") REFERENCES "public"."meeting_endpoints"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_tracks" ADD CONSTRAINT "meeting_tracks_organization_id_endpoint_id_connection_id_meeting_connections_organization_id_endpoint_id_id_fk" FOREIGN KEY ("organization_id","endpoint_id","connection_id") REFERENCES "public"."meeting_connections"("organization_id","endpoint_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_tracks" ADD CONSTRAINT "meeting_track_source_fk" FOREIGN KEY ("organization_id","source_track_id") REFERENCES "public"."meeting_tracks"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_rings" ADD CONSTRAINT "meeting_rings_organization_id_call_id_meeting_calls_organization_id_id_fk" FOREIGN KEY ("organization_id","call_id") REFERENCES "public"."meeting_calls"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_rings" ADD CONSTRAINT "meeting_rings_organization_id_caller_endpoint_id_meeting_endpoints_organization_id_id_fk" FOREIGN KEY ("organization_id","caller_endpoint_id") REFERENCES "public"."meeting_endpoints"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_rings" ADD CONSTRAINT "meeting_rings_caller_organization_id_caller_actor_entity_id_actors_organization_id_entity_id_fk" FOREIGN KEY ("caller_organization_id","caller_actor_entity_id") REFERENCES "public"."actors"("organization_id","entity_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_rings" ADD CONSTRAINT "meeting_rings_target_organization_id_target_actor_entity_id_actors_organization_id_entity_id_fk" FOREIGN KEY ("target_organization_id","target_actor_entity_id") REFERENCES "public"."actors"("organization_id","entity_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "meeting_call_live_unique" ON "meeting_calls" USING btree ("conversation_id") WHERE "meeting_calls"."ended_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "meeting_connection_live_direction_unique" ON "meeting_connections" USING btree ("endpoint_id","direction") WHERE "meeting_connections"."retired_at" IS NULL;--> statement-breakpoint
CREATE INDEX "meeting_connection_cleanup_idx" ON "meeting_connections" USING btree ("cleanup_at") WHERE "meeting_connections"."provider_session_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "meeting_endpoint_live_actor_unique" ON "meeting_endpoints" USING btree ("call_id","actor_entity_id") WHERE "meeting_endpoints"."ended_at" IS NULL;--> statement-breakpoint
CREATE INDEX "meeting_endpoint_live_actor_idx" ON "meeting_endpoints" USING btree ("actor_entity_id") WHERE "meeting_endpoints"."ended_at" IS NULL;--> statement-breakpoint
CREATE INDEX "meeting_endpoint_call_idx" ON "meeting_endpoints" USING btree ("call_id","id");--> statement-breakpoint
CREATE INDEX "meeting_endpoint_turn_cleanup_idx" ON "meeting_endpoints" USING btree ("id") WHERE "meeting_endpoints"."ended_at" IS NOT NULL AND "meeting_endpoints"."turn_username" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "meeting_track_connection_idx" ON "meeting_tracks" USING btree ("connection_id");--> statement-breakpoint
CREATE INDEX "meeting_track_endpoint_idx" ON "meeting_tracks" USING btree ("endpoint_id");--> statement-breakpoint
CREATE INDEX "meeting_track_source_idx" ON "meeting_tracks" USING btree ("source_track_id");--> statement-breakpoint
CREATE UNIQUE INDEX "meeting_ring_pending_unique" ON "meeting_rings" USING btree ("call_id","caller_actor_entity_id","target_actor_entity_id") WHERE "meeting_rings"."state" = 'pending';--> statement-breakpoint
CREATE INDEX "meeting_ring_target_idx" ON "meeting_rings" USING btree ("target_organization_id","target_actor_entity_id","state");--> statement-breakpoint
CREATE INDEX "meeting_ring_call_idx" ON "meeting_rings" USING btree ("call_id");
