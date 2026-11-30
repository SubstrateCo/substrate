-- Merged MCP tools: archive_record, delete_record, share_record, search and others replaced 36
-- older tools. A pending proposal for a retired tool can no longer run, so it expires now instead
-- of failing when the owner approves it. Decided proposals and replay receipts stay as history.
UPDATE "agent_requests"
SET "status" = 'expired'
WHERE "kind" = 'proposal'
  AND "status" = 'pending'
  AND "proposed_action" ->> 'tool' IN (
    'archive_project', 'restore_project', 'archive_crm_record', 'archive_contact',
    'archive_company', 'delete_project', 'delete_task', 'delete_interaction', 'share_project',
    'revoke_project_access', 'share_crm_record', 'revoke_crm_access', 'share_table',
    'share_interface', 'list_task_activity', 'list_table_activity', 'create_contact_from_message',
    'create_crm_from_message', 'publish_interaction', 'create_crm_follow_up', 'list_crm_follow_ups',
    'search_names', 'search_content', 'list_linked_messages', 'search_interactions', 'find_contacts',
    'get_crm_settings', 'get_crm_pipeline', 'list_interfaces', 'move_task', 'transition_crm_deal',
    'add_task_link', 'remove_task_link', 'get_record_discussion', 'attach_message', 'detach_message'
  );
