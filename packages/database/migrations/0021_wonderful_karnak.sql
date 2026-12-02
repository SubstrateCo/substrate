DROP INDEX "agent_turns_live_folder_unique";--> statement-breakpoint
ALTER TABLE "user_agents" ADD COLUMN "max_concurrent_turns" integer DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_turns" ADD COLUMN "execution_slot" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
WITH live_slots AS (
  SELECT id, row_number() OVER (PARTITION BY user_agent_id ORDER BY created_at, id) - 1 AS slot
  FROM agent_turns
  WHERE status IN ('assigned', 'running', 'waiting', 'stopping')
)
UPDATE agent_turns SET execution_slot = live_slots.slot
FROM live_slots WHERE agent_turns.id = live_slots.id;--> statement-breakpoint
CREATE UNIQUE INDEX "agent_turns_live_session_unique" ON "agent_turns" USING btree ("session_id") WHERE "agent_turns"."status" IN ('assigned', 'running', 'waiting', 'stopping');--> statement-breakpoint
CREATE UNIQUE INDEX "agent_turns_live_agent_slot_unique" ON "agent_turns" USING btree ("user_agent_id","execution_slot") WHERE "agent_turns"."status" IN ('assigned', 'running', 'waiting', 'stopping');--> statement-breakpoint
ALTER TABLE "user_agents" ADD CONSTRAINT "user_agents_concurrency_check" CHECK ("user_agents"."max_concurrent_turns" BETWEEN 1 AND 3);
