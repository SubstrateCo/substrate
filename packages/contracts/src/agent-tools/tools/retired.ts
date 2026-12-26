/**
 * Tools that were merged into others, with what to call instead. Stored calls to them are not
 * rewritten: a stale proposal fails with this hint.
 */
export const retiredTools = {
  archive_project: "archive_records",
  restore_project: "archive_records with archived false",
  archive_contact: "archive_records",
  archive_company: "archive_records",
  delete_project: "delete_records with recordType project and recordIds",
  delete_task: "delete_records with recordType task and recordIds",
  delete_interaction: "search for supported record types; the Interactions app was removed",
  list_interactions: "search for supported record types; the Interactions app was removed",
  create_interactions: "search for supported record types; the Interactions app was removed",
  update_interactions: "search for supported record types; the Interactions app was removed",
  delete_record: "delete_records with recordType and recordIds",
  share_project: "share_record",
  revoke_project_access: "share_record with level null",
  share_table: "search for supported record types; the Tables app was removed",
  list_tables: "search for supported record types; the Tables app was removed",
  query_table_rows: "search for supported record types; the Tables app was removed",
  create_table: "search for supported record types; the Tables app was removed",
  update_table: "search for supported record types; the Tables app was removed",
  mutate_table_rows: "search for supported record types; the Tables app was removed",
  delete_table_rows: "search for supported record types; the Tables app was removed",
  share_interface: "share_record",
  list_task_activity: "list_activity",
  list_table_activity: "search for supported record types; the Tables app was removed",
  create_contact_from_message: "create_contacts with records[].sourceMessageId",
  publish_interaction: "search for supported record types; the Interactions app was removed",
  search_names: 'search with match "name"',
  search_content: "search",
  list_linked_messages: "list_related with group messages",
  search_interactions: "search for supported record types; the Interactions app was removed",
  find_contacts: "list_contacts with email or phone",
  move_task: "update_tasks with updates[].changes.projectId or updates[].changes.parentTaskId",
  add_task_link: "link_records with a relation",
  remove_task_link: "unlink_records with a relation",
  get_record_discussion: "reply with to.recordId, and list_related to read it",
  attach_message: "link_records with messageId",
  detach_message: "unlink_records with messageId",
} as const satisfies Record<string, string>;

type RetiredTool = keyof typeof retiredTools;

function isRetired(name: string): name is RetiredTool {
  return Object.hasOwn(retiredTools, name);
}

/** A sentence for a call to a retired tool, or undefined for any other name. */
export function retiredToolHint(name: string) {
  return isRetired(name) ? `${name} was replaced: use ${retiredTools[name]}.` : undefined;
}
