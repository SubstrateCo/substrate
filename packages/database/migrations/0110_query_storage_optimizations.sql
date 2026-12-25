DROP INDEX IF EXISTS "entity_activity_request_idx";--> statement-breakpoint
DROP INDEX "agent_work_items_pending_thread_unique";--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.extract_person_mention_ids(body text)
RETURNS uuid[]
LANGUAGE sql
IMMUTABLE
STRICT
PARALLEL SAFE
SET search_path = pg_catalog
AS $$
  SELECT CASE
    WHEN pg_catalog.strpos(pg_catalog.lower(body), '@[person:') = 0 THEN '{}'::uuid[]
    ELSE COALESCE(
      (
        SELECT pg_catalog.array_agg(DISTINCT m[1]::uuid ORDER BY m[1]::uuid)
        FROM pg_catalog.regexp_matches(
          body,
          '@\[person:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\]',
          'gi'
        ) AS m
      ),
      '{}'::uuid[]
    )
  END
$$;--> statement-breakpoint
ALTER TABLE "messaging_messages" ADD COLUMN "mentioned_actor_ids" uuid[] GENERATED ALWAYS AS (public.extract_person_mention_ids(body)) STORED NOT NULL;--> statement-breakpoint
ALTER TABLE "entity_activity" ADD CONSTRAINT "entity_activity_organization_id_unique" UNIQUE("organization_id","id");--> statement-breakpoint
ALTER TABLE "access_requests" ADD CONSTRAINT "access_requests_organization_id_unique" UNIQUE("organization_id","id");--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "group_key" text;--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "actor_organization_id" text;--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "actor_entity_id" uuid;--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "activity_id" uuid;--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "access_request_id" uuid;--> statement-breakpoint
WITH resolved AS (
  SELECT
    n.id,
    CASE
      WHEN n.entity_id IS NOT NULL THEN 'entity:' || n.entity_id::text
      WHEN n.kind = 'reaction' THEN 'reaction:' || n.message_id::text || ':' || coalesce(n.reaction_emoji, '')
      ELSE 'thread:' || coalesce(m.thread_id, m.id, n.message_id)::text
    END AS group_key,
    ea.id AS activity_id,
    ar.id AS access_request_id,
    CASE
      WHEN n.reaction_actor_entity_id IS NOT NULL THEN n.reaction_actor_organization_id
      WHEN m.author_actor_entity_id IS NOT NULL THEN m.author_organization_id
      WHEN ea.actor_entity_id IS NOT NULL THEN ea.organization_id
      WHEN ar.id IS NOT NULL AND n.kind = 'access_requested' THEN ar.organization_id
      WHEN ar.id IS NOT NULL AND ar.decided_by_actor_entity_id IS NOT NULL THEN ar.organization_id
      ELSE NULL
    END AS actor_organization_id,
    CASE
      WHEN n.reaction_actor_entity_id IS NOT NULL THEN n.reaction_actor_entity_id
      WHEN m.author_actor_entity_id IS NOT NULL THEN m.author_actor_entity_id
      WHEN ea.actor_entity_id IS NOT NULL THEN ea.actor_entity_id
      WHEN ar.id IS NOT NULL AND n.kind = 'access_requested' THEN ar.requester_actor_entity_id
      WHEN ar.id IS NOT NULL AND ar.decided_by_actor_entity_id IS NOT NULL THEN ar.decided_by_actor_entity_id
      ELSE NULL
    END AS actor_entity_id
  FROM "notifications" n
  LEFT JOIN "messaging_messages" m
    ON n.entity_id IS NULL AND m.id = n.message_id
  LEFT JOIN "entity_activity" ea
    ON n.kind IN ('assignment', 'update', 'access_granted', 'access_changed', 'access_removed')
    AND ea.organization_id = n.organization_id
    AND ea.entity_id = n.entity_id
    AND ea.id = substring(n.event_key from '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')::uuid
  LEFT JOIN "access_requests" ar
    ON n.kind IN ('access_requested', 'access_denied', 'access_granted')
    AND ar.organization_id = n.organization_id
    AND ar.resource_entity_id = n.entity_id
    AND ar.id = substring(regexp_replace(n.event_key, ':decision$', '') from '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')::uuid
)
UPDATE "notifications" n
SET
  "group_key" = r.group_key,
  "activity_id" = r.activity_id,
  "access_request_id" = r.access_request_id,
  "actor_organization_id" = CASE WHEN a.entity_id IS NOT NULL THEN r.actor_organization_id END,
  "actor_entity_id" = CASE WHEN a.entity_id IS NOT NULL THEN r.actor_entity_id END
FROM resolved r
LEFT JOIN "actors" a
  ON a.organization_id = r.actor_organization_id
  AND a.entity_id = r.actor_entity_id
WHERE n.id = r.id;--> statement-breakpoint
ALTER TABLE "notifications" ALTER COLUMN "group_key" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_sessions" ADD COLUMN "task_entity_id" uuid GENERATED ALWAYS AS (CASE WHEN kind = 'task' THEN substring(split_part(key, ':', 2) from '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$')::uuid END) STORED;--> statement-breakpoint
ALTER TABLE "agent_sessions" ADD COLUMN "subscription_id" uuid GENERATED ALWAYS AS (CASE WHEN kind = 'subscription' THEN substring(split_part(key, ':', 2) from '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$')::uuid END) STORED;--> statement-breakpoint
ALTER TABLE "agent_work_items" ADD COLUMN "subscription_id" uuid GENERATED ALWAYS AS (substring(source_ref->>'subscriptionId' from '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$')::uuid) STORED;--> statement-breakpoint
ALTER TABLE "agent_work_items" ADD COLUMN "subscription_revision" integer GENERATED ALWAYS AS (CASE WHEN (source_ref->>'revision') ~ '^[0-9]+$' THEN (source_ref->>'revision')::integer END) STORED;--> statement-breakpoint
ALTER TABLE "agent_work_items" ADD COLUMN "parent_turn_id" uuid GENERATED ALWAYS AS (substring(coalesce(source_ref->>'setInTurnId', source_ref->>'turnId') from '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$')::uuid) STORED;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notification_actor_fk" FOREIGN KEY ("actor_organization_id","actor_entity_id") REFERENCES "public"."actors"("organization_id","entity_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notification_activity_fk" FOREIGN KEY ("organization_id","activity_id") REFERENCES "public"."entity_activity"("organization_id","id") ON DELETE SET NULL ("activity_id") ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notification_access_request_fk" FOREIGN KEY ("organization_id","access_request_id") REFERENCES "public"."access_requests"("organization_id","id") ON DELETE SET NULL ("access_request_id") ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_sessions" ADD CONSTRAINT "agent_sessions_task_entity_fk" FOREIGN KEY ("organization_id","task_entity_id") REFERENCES "public"."entities"("organization_id","entity_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "messaging_message_mentioned_actors_idx" ON "messaging_messages" USING gin ("mentioned_actor_ids") WHERE cardinality("messaging_messages"."mentioned_actor_ids") > 0;--> statement-breakpoint
CREATE INDEX "notification_recipient_group_idx" ON "notifications" USING btree ("organization_id","recipient_actor_entity_id","group_key","created_at","id");--> statement-breakpoint
CREATE INDEX "notification_activity_idx" ON "notifications" USING btree ("organization_id","activity_id") WHERE "notifications"."activity_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "notification_access_request_idx" ON "notifications" USING btree ("organization_id","access_request_id") WHERE "notifications"."access_request_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "agent_sessions_task_entity_idx" ON "agent_sessions" USING btree ("organization_id","task_entity_id") WHERE "agent_sessions"."task_entity_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "agent_sessions_subscription_idx" ON "agent_sessions" USING btree ("user_agent_id","subscription_id") WHERE "agent_sessions"."subscription_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "agent_work_items_subscription_idx" ON "agent_work_items" USING btree ("user_agent_id","subscription_id") WHERE "agent_work_items"."subscription_id" IS NOT NULL AND "agent_work_items"."status" IN ('pending', 'submitted', 'confirmed_unconsumed', 'uncertain');--> statement-breakpoint
CREATE INDEX "agent_work_items_parent_turn_idx" ON "agent_work_items" USING btree ("session_id","parent_turn_id") WHERE "agent_work_items"."parent_turn_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "agent_work_items_pending_thread_unique" ON "agent_work_items" USING btree ("session_id","subscription_id","subscription_revision",("source_ref"->'thread'->>'id'),coalesce("goal_turn_id", "session_id"),coalesce("collaboration_root_turn_id", "session_id")) WHERE "agent_work_items"."source" = 'subscription_event' AND "agent_work_items"."status" = 'pending' AND "agent_work_items"."turn_id" IS NULL AND "agent_work_items"."source_ref"->'thread' IS NOT NULL AND "agent_work_items"."source_ref"->'thread'->>'sealed' IS NULL;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notification_actor_check" CHECK (("notifications"."actor_organization_id" IS NULL) = ("notifications"."actor_entity_id" IS NULL));--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notification_group_key_check" CHECK (length("notifications"."group_key") > 0);
