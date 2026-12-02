-- The owner must approve the new typed batch, not a rewritten single-record call.
UPDATE "agent_requests"
SET "status" = 'expired'
WHERE "kind" = 'proposal'
  AND "status" = 'pending'
  AND "proposed_action" ->> 'tool' = 'delete_record';
