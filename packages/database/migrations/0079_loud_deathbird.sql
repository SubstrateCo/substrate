ALTER TABLE "agent_routines" ADD COLUMN "pause_reason" text;--> statement-breakpoint
ALTER TABLE "agent_routines" ADD COLUMN "paused_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "agent_subscriptions" ADD COLUMN "paused_at" timestamp with time zone;--> statement-breakpoint
UPDATE "agent_routines" SET "pause_reason" = 'owner', "paused_at" = date_trunc('milliseconds', "updated_at")
WHERE NOT "enabled";--> statement-breakpoint
UPDATE "agent_subscriptions" SET "paused_at" = date_trunc('milliseconds', "updated_at")
WHERE "status" = 'paused';--> statement-breakpoint
UPDATE "agent_requests" r SET "status" = 'expired', "resolved_at" = now()
WHERE r."status" = 'pending' AND r."kind" = 'proposal'
  AND r."proposed_action"->>'tool' = 'reply'
  AND EXISTS (
    SELECT 1 FROM "agent_turns" t JOIN "agent_sessions" s ON s."id" = t."session_id"
    WHERE t."id" = r."turn_id" AND t."organization_id" = r."organization_id"
      AND s."kind" IN ('routine', 'subscription')
  );
