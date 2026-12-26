ALTER TABLE "agent_subscriptions" DROP CONSTRAINT "agent_subscriptions_groups_check";--> statement-breakpoint
ALTER TABLE "agent_subscriptions" DROP CONSTRAINT "agent_subscriptions_root_only_check";--> statement-breakpoint
ALTER TABLE "agent_subscriptions" ADD COLUMN "filter" jsonb;--> statement-breakpoint
ALTER TABLE "agent_subscriptions" ADD COLUMN "mode" text DEFAULT 'observation' NOT NULL;--> statement-breakpoint
UPDATE agent_subscriptions
SET filter = jsonb_build_object(
      'groups', groups,
      'changedFields', changed_fields,
      'taskStatus', task_status,
      'rootMessagesOnly', root_messages_only
    ),
    mode = CASE WHEN standing THEN 'standing'
                WHEN stop_on_completion THEN 'completion_watch'
                ELSE 'observation' END;--> statement-breakpoint
ALTER TABLE agent_subscriptions
  ALTER COLUMN filter SET NOT NULL,
  DROP COLUMN root_messages_only,
  DROP COLUMN groups,
  DROP COLUMN changed_fields,
  DROP COLUMN task_status,
  DROP COLUMN stop_on_completion,
  DROP COLUMN standing;--> statement-breakpoint
ALTER TABLE "agent_subscriptions" ADD CONSTRAINT "agent_subscriptions_filter_check" CHECK (("agent_subscriptions"."filter" ?& array['groups', 'changedFields', 'taskStatus', 'rootMessagesOnly'])
        AND jsonb_array_length("agent_subscriptions"."filter"->'groups') > 0
        AND jsonb_typeof("agent_subscriptions"."filter"->'changedFields') = 'array'
        AND jsonb_typeof("agent_subscriptions"."filter"->'taskStatus') IN ('string', 'null')
        AND jsonb_typeof("agent_subscriptions"."filter"->'rootMessagesOnly') = 'boolean');--> statement-breakpoint
ALTER TABLE "agent_subscriptions" ADD CONSTRAINT "agent_subscriptions_root_only_check" CHECK ("agent_subscriptions"."filter"->'rootMessagesOnly' = 'false'::jsonb OR ("agent_subscriptions"."scope" = 'conversation' AND "agent_subscriptions"."scope_thread_id" IS NULL));
