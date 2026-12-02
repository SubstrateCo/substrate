ALTER TABLE "agent_turns" ADD COLUMN "device_slot" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
WITH live_slots AS (
  SELECT id, row_number() OVER (PARTITION BY lease_device_id ORDER BY created_at, id) - 1 AS slot
  FROM agent_turns
  WHERE status IN ('assigned', 'running', 'waiting', 'stopping')
)
UPDATE agent_turns SET device_slot = live_slots.slot
FROM live_slots WHERE agent_turns.id = live_slots.id;--> statement-breakpoint
CREATE UNIQUE INDEX "agent_turns_live_device_slot_unique" ON "agent_turns" USING btree ("lease_device_id","device_slot") WHERE "agent_turns"."status" IN ('assigned', 'running', 'waiting', 'stopping');
