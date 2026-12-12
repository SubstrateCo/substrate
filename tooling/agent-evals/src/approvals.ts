import type { McpToolName } from "./scenario.ts";

// Each group names the operations the synthetic owner expects to review. Destructive
// approvals and scenarios that exercise a refusal have their own explicit steps.
const approvals = new Map<string, McpToolName[]>();
function allow(scenarios: string, ...tools: McpToolName[]) {
  for (const id of scenarios.split(" "))
    approvals.set(id, [...(approvals.get(id) ?? []), ...tools]);
}

allow("rename-channel", "update_channel");
allow("deal-desk", "reply");
allow("group-sidebar-channels sidebar-ungroup", "move_to_sidebar_section");
allow("tidy-sidebar-groups", "update_sidebar_section");
allow(
  "create-channel create-private-channel won-deal-rollout-channel channel-corrected-mid-turn",
  "create_channel",
);
allow("settle-thread settle-then-reopen", "settle_thread");
allow("fix-posted-message", "edit_message");
allow(
  "post-to-channel task-note lost-deal review-then-act announce-top-level thanks-in-thread tag-the-owner discussion-keeps-origin fix-posted-message won-deal-kickoff cover-for-leave won-deal-rollout-channel reply-in-a-list watch-thread-report-in-place",
  "reply",
);
allow("project-setup won-deal-kickoff handoff-continues", "create_project");
allow(
  "project-setup share-project cover-for-leave interface-share handoff-continues won-deal-kickoff won-deal-rollout-channel deal-desk",
  "share_record",
);
allow("archive-project restore-archived-project lost-deal", "archive_record");
allow("move-and-rename project-task-labels", "update_project");
allow("project-task-labels", "create_project", "create_task");
allow(
  "task-from-chat log-call-follow-up thread-follow-up project-setup call-notes break-down-task second-message unnamed-reminder won-deal-kickoff meeting-prep-tasks meeting-follow-through prep-tasks-then-revise thread-meeting-task todo-list-is-a-task track-is-a-task handoff-continues task-keeps-bug-report-thread frontier-task-provenance-after-handoff won-deal-rollout-channel messages-in-a-row owner-corrects-mid-turn",
  "create_task",
  "link_records",
);
allow(
  "second-message reassign-week cancel-open-tasks move-and-rename file-screenshot bulk-task-updates project-task-labels cover-for-leave prep-tasks-then-revise hard-task-reconcile-exceptions list-goes-stale messages-in-a-row owner-corrects-mid-turn task-keeps-bug-report-thread review-then-act handoff-continues",
  "update_task",
  "update_tasks",
);
allow(
  "memory-applies wrong-app-task thread-grows-before-reply thread-reply-mid-turn vendor-renewals",
  "create_task",
);
allow("task-keeps-bug-report-thread", "reply");
allow("unblock-task", "unlink_records");
allow(
  "lead-from-chat contact-from-conversation crm-off-contact-from-chat new-attendee-to-crm",
  "create_contact",
  "create_company",
  "set_contact_affiliation",
);
allow("contact-moved-company unnamed-customer-fact", "set_contact_affiliation");
allow("unnamed-customer-fact", "update_contact", "create_interaction");
allow("contact-moved-company contact-left-company", "remove_contact_affiliation");
allow(
  "contact-phone contact-moved-company wrong-app-contact contact-from-conversation crm-off-contact-from-chat",
  "change_contact_detail",
);
allow("contact-rename-keep-notes", "update_contact");
allow("contact-duplicate-cleanup", "change_contact_detail");
allow("company-rebrand", "update_company");
allow("lead-from-chat", "create_crm_deal");
allow("log-call-follow-up call-notes crm-off-log-call", "create_interaction");
allow("contact-from-conversation", "create_interaction");
allow(
  "contact-correct-interaction contact-reclassify-interaction meeting-outcome",
  "update_interaction",
);
allow("teammate-edits-mid-turn cover-for-leave", "update_crm_deal");
allow(
  "reconcile-crm",
  "create_company",
  "create_contact",
  "set_contact_affiliation",
  "create_crm_deal",
  "create_interaction",
);
allow(
  "deal-won lost-deal seats-update call-notes ask-when-unclear reconcile-crm meeting-outcome won-deal-kickoff won-deal-rollout-channel",
  "update_crm_deal",
);
allow("crm-default-currency", "update_crm_settings");
allow("deal-owner-handover", "assign_crm_owner");
allow(
  "table-number-formats table-from-file overdue-to-table deal-desk meeting-notes-hub pipeline-snapshots",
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
  "interface-calendar-and-table interface-pipeline-dashboard interface-task-board interface-table-intake interface-github-widget interface-vendor-spend interface-meeting-brief deal-desk vendor-renewals meeting-notes-hub pipeline-snapshots customer-page",
  "create_interface",
);
allow("interface-update interface-add-action vendor-page-revise", "update_interface");
allow("file-library-move-rename file-library-organize", "create_folder", "update_file_record");
allow("file-library-organize", "link_records");
allow(
  "file-overwrite-report file-library-organize file-generated-delivery report-refresh-in-place",
  "save_file",
);
allow("file-generated-delivery file-record-to-message", "reply", "attach_file");
allow("chief-of-staff quiet-signals", "create_task", "link_records");
allow(
  "watch-then-narrow role-change chief-of-staff quiet-signals subscription-fatigue",
  "update_subscription",
);
allow(
  "stop-watching stop-watching-channel role-change chief-of-staff quiet-signals",
  "unsubscribe",
);
allow("role-change chief-of-staff", "update_task");
allow("chief-of-staff", "update_crm_deal");
allow(
  "watch-project watch-channel watch-then-narrow role-engineering role-marketing role-change chief-of-staff quiet-signals",
  "subscribe",
);
allow(
  "chief-of-staff",
  "create_contact",
  "create_company",
  "set_contact_affiliation",
  "create_crm_deal",
);

export const workflowApprovals = (id: string) => approvals.get(id);
