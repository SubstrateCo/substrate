import type { McpToolName } from "./scenario.ts";

// Each group names the operations the synthetic owner expects to review. Destructive
// approvals and scenarios that exercise a refusal have their own explicit steps.
const approvals = new Map<string, McpToolName[]>();
function allow(scenarios: string, ...tools: McpToolName[]) {
  for (const id of scenarios.split(" "))
    approvals.set(id, [...(approvals.get(id) ?? []), ...tools]);
}

allow("rename-channel", "update_channel");
allow("group-sidebar-channels sidebar-ungroup", "move_to_sidebar_section");
allow("tidy-sidebar-groups", "update_sidebar_section");
allow("create-channel create-private-channel channel-corrected-mid-turn", "create_channel");
allow("settle-thread settle-then-reopen", "settle_thread");
allow("fix-posted-message", "edit_message");
allow(
  "post-to-channel task-note review-then-act announce-top-level thanks-in-thread tag-the-owner discussion-keeps-origin fix-posted-message reply-in-a-list watch-thread-report-in-place",
  "reply",
);
allow("project-setup handoff-continues", "create_projects");
allow("project-setup share-project interface-share handoff-continues", "share_record");
allow("archive-project restore-archived-project batch-archive-projects", "archive_records");
allow("move-and-rename project-task-labels", "update_projects");
allow("project-task-labels", "create_projects", "create_tasks");
allow(
  "task-from-chat log-call-follow-up thread-follow-up project-setup call-notes break-down-task second-message unnamed-reminder meeting-prep-tasks meeting-follow-through prep-tasks-then-revise thread-meeting-task todo-list-is-a-task track-is-a-task handoff-continues task-keeps-bug-report-thread frontier-task-provenance-after-handoff messages-in-a-row owner-corrects-mid-turn",
  "create_tasks",
  "link_records",
);
allow(
  "second-message reassign-week cancel-open-tasks move-and-rename file-screenshot bulk-task-updates project-task-labels prep-tasks-then-revise hard-task-reconcile-exceptions list-goes-stale messages-in-a-row owner-corrects-mid-turn task-keeps-bug-report-thread review-then-act handoff-continues",
  "update_tasks",
);
allow(
  "memory-applies wrong-app-task thread-grows-before-reply thread-reply-mid-turn vendor-renewals",
  "create_tasks",
);
allow("task-keeps-bug-report-thread", "reply");
allow("unblock-task", "unlink_records");
allow(
  "lead-from-chat contact-from-conversation contact-from-chat new-attendee-to-contacts",
  "create_contacts",
  "create_companies",
  "set_contact_affiliation",
);
allow("contact-moved-company unnamed-customer-fact", "set_contact_affiliation");
allow("unnamed-customer-fact", "update_contacts", "create_interactions");
allow("contact-moved-company contact-left-company", "remove_contact_affiliation");
allow(
  "contact-phone contact-moved-company wrong-app-contact contact-from-conversation contact-from-chat",
  "change_contact_detail",
);
allow("contact-rename-keep-notes", "update_contacts");
allow("contact-duplicate-cleanup", "change_contact_detail");
allow("company-rebrand", "update_companies");
allow("create-missing-companies", "create_companies");
allow("log-call-follow-up call-notes log-call", "create_interactions");
allow("contact-from-conversation", "create_interactions");
allow(
  "contact-correct-interaction contact-reclassify-interaction meeting-outcome",
  "update_interactions",
);
allow(
  "table-number-formats table-from-file overdue-to-table meeting-notes-hub",
  "create_table",
  "mutate_table_rows",
);
allow("table-schema-change table-saved-view vendor-renewals", "update_table");
allow(
  "table-update-cells table-fill-empty table-schema-change meetings-to-table vendor-renewals hard-table-reconcile-current-state frontier-table-paginated-bulk",
  "mutate_table_rows",
);
allow("vendor-page-revise", "create_interface");
allow("file-log", "attach_file");
allow(
  "interface-calendar-and-table interface-task-board interface-table-intake interface-github-widget interface-vendor-spend interface-meeting-brief vendor-renewals meeting-notes-hub customer-page",
  "create_interface",
);
allow("interface-update vendor-page-revise", "update_interface");
allow("file-library-move-rename file-library-organize", "create_folder", "update_file_record");
allow("file-library-organize", "link_records");
allow("file-overwrite-report file-library-organize file-generated-delivery", "save_file");
allow("file-generated-delivery file-record-to-message", "reply", "attach_file");
allow("chief-of-staff quiet-signals", "create_tasks", "link_records");
allow(
  "watch-then-narrow role-change chief-of-staff quiet-signals subscription-fatigue",
  "update_subscription",
);
allow(
  "stop-watching stop-watching-channel role-change chief-of-staff quiet-signals",
  "unsubscribe",
);
allow("role-change chief-of-staff", "update_tasks");
allow(
  "watch-project watch-channel watch-then-narrow role-engineering role-marketing role-change chief-of-staff quiet-signals",
  "subscribe",
);
allow("chief-of-staff", "create_contacts", "create_companies", "set_contact_affiliation");

export const workflowApprovals = (id: string) => approvals.get(id);
