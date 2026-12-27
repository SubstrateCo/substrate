-- Owners must approve the replacement batch, not a rewritten action.
-- Native and external proposals share agent_requests. Keep decided history and receipts intact.
CREATE TEMP TABLE retired_batch_requests ON COMMIT DROP AS
  WITH expired AS (
    UPDATE agent_requests
    SET status = 'expired', resolved_at = now(), delivered_at = now()
    WHERE kind = 'proposal' AND status = 'pending' AND (
      proposed_action->>'tool' IN (
        'change_contact_detail', 'set_contact_affiliation', 'remove_contact_affiliation',
        'link_records', 'unlink_records', 'list_routines', 'list_wakes',
        'move_to_sidebar_section', 'update_sidebar_section', 'get_record', 'request_access',
        'share_record', 'attach_file', 'create_interface', 'update_interface',
        'create_custom_table', 'configure_custom_table', 'mutate_custom_rows', 'query_custom_rows',
        'create_channel', 'update_channel', 'settle_thread', 'edit_message',
        'create_folder', 'save_file', 'update_file_record',
        'subscribe', 'update_subscription', 'unsubscribe'
      )
      OR (proposed_action->>'tool' = 'delete_custom_rows'
        AND (proposed_action->'input') ? 'mutations')
    )
    RETURNING organization_id, user_agent_id, id, turn_id
  )
  SELECT * FROM expired;--> statement-breakpoint

-- Do not strand a host on an approval that can no longer arrive. A turn with another
-- pending request, or one still running, must keep its current lifecycle.
CREATE TEMP TABLE retired_batch_waiting_turns ON COMMIT DROP AS
  WITH cancelled AS (
    UPDATE agent_turns t
    SET status = 'cancelled', auto_continue = false, finished_at = now(),
      lease_device_id = NULL, lease_expires_at = NULL, attention_reason = NULL,
      collaboration_state = CASE WHEN collaboration_state = 'active' THEN 'stopped' ELSE collaboration_state END
    WHERE t.status = 'waiting'
      AND EXISTS (SELECT 1 FROM retired_batch_requests r
        WHERE (r.organization_id, r.user_agent_id, r.turn_id) = (t.organization_id, t.user_agent_id, t.id))
      AND NOT EXISTS (SELECT 1 FROM agent_requests r
        WHERE r.turn_id = t.id AND r.status = 'pending')
    RETURNING organization_id, user_agent_id, id, session_id
  )
  SELECT * FROM cancelled;--> statement-breakpoint

UPDATE agent_work_items w SET status = 'dropped', reason = 'Agent operation retired'
  WHERE w.status IN ('pending', 'submitted', 'confirmed_unconsumed', 'uncertain') AND (
    EXISTS (SELECT 1 FROM retired_batch_requests r
      WHERE (r.organization_id, r.user_agent_id) = (w.organization_id, w.user_agent_id)
        AND w.source_ref->>'requestId' = r.id::text)
    OR EXISTS (SELECT 1 FROM retired_batch_waiting_turns t
      WHERE (t.organization_id, t.user_agent_id, t.id) = (w.organization_id, w.user_agent_id, w.turn_id))
  );--> statement-breakpoint

UPDATE agent_sessions s SET status = 'idle', updated_at = now()
  WHERE s.status = 'working'
    AND EXISTS (SELECT 1 FROM retired_batch_waiting_turns t
      WHERE (t.organization_id, t.user_agent_id, t.session_id) = (s.organization_id, s.user_agent_id, s.id))
    AND NOT EXISTS (SELECT 1 FROM agent_turns t
      WHERE t.session_id = s.id AND t.status IN ('assigned', 'running', 'waiting', 'stopping'));--> statement-breakpoint

-- Suppress result delivery without consuming the external assistant's original source item.
DELETE FROM external_wake_deliveries d USING external_inbox_items i, retired_batch_requests r
  WHERE d.item_id = i.id
    AND (i.organization_id, i.assistant_id) = (r.organization_id, r.user_agent_id)
    AND i.source_ref->>'requestId' = r.id::text;--> statement-breakpoint

UPDATE external_inbox_items i SET state = 'handled', handled_at = now(), revision = revision + 1
  FROM retired_batch_requests r
  WHERE i.state = 'unhandled'
    AND (i.organization_id, i.assistant_id) = (r.organization_id, r.user_agent_id)
    AND i.source_ref->>'requestId' = r.id::text;
