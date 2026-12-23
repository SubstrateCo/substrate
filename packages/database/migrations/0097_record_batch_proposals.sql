-- Earlier unattended-work policy could propose ordinary record writes. Retired single-record
-- calls must expire, not be rewritten into batches the owner has not approved. Both native and
-- external proposals use agent_requests. Keep decided requests and replay receipts as history.
UPDATE "agent_requests"
SET "status" = 'expired', "resolved_at" = now()
WHERE "kind" = 'proposal'
  AND "status" = 'pending'
  AND (
    "proposed_action" ->> 'tool' IN (
      'create_company', 'update_company', 'create_contact', 'update_contact',
      'create_interaction', 'update_interaction', 'create_project', 'update_project',
      'create_task', 'update_task', 'archive_record'
    )
    -- update_tasks keeps its name, but new batches identify each task with recordId.
    OR (
      "proposed_action" ->> 'tool' = 'update_tasks'
      AND jsonb_typeof("proposed_action" -> 'input' -> 'updates') = 'array'
      AND "proposed_action" @? '$.input.updates[*].taskId'
      AND NOT ("proposed_action" @? '$.input.updates[*].recordId')
    )
  );
