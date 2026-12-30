import type { McpToolName } from "./scenario.ts";

// Each group names the operations the synthetic owner expects to review. Destructive
// approvals and scenarios that exercise a refusal have their own explicit steps.
const approvals = new Map<string, McpToolName[]>();
function allow(scenarios: string, ...tools: McpToolName[]) {
  for (const id of scenarios.split(" "))
    approvals.set(id, [...(approvals.get(id) ?? []), ...tools]);
}

allow("rename-channel", "update_channels");
allow(
  "group-sidebar-channels sidebar-ungroup tidy-sidebar-groups group-sidebar-records",
  "update_sidebar_sections",
);
allow("create-channel create-private-channel channel-corrected-mid-turn", "create_channels");
allow("settle-thread settle-then-reopen", "update_threads");
allow("fix-posted-message", "update_messages");
allow(
  "post-to-channel task-note review-then-act announce-top-level thanks-in-thread tag-the-owner discussion-keeps-origin fix-posted-message reply-in-a-list watch-thread-report-in-place",
  "reply",
);
allow("project-setup handoff-continues batch-create-projects", "create_projects");
allow("project-setup share-project interface-share handoff-continues", "share_records");
allow("archive-project restore-archived-project batch-archive-projects", "archive_records");
allow("move-and-rename batch-update-projects", "update_projects");
allow(
  "project-task-labels",
  "create_projects",
  "create_tasks",
  "create_labels",
  "update_labels",
  "update_record_labels",
);
allow(
  "task-from-chat thread-follow-up project-setup break-down-task second-message unnamed-reminder meeting-prep-tasks meeting-follow-through prep-tasks-then-revise thread-meeting-task todo-list-is-a-task track-is-a-task handoff-continues task-keeps-bug-report-thread frontier-task-provenance-after-handoff messages-in-a-row owner-corrects-mid-turn",
  "create_tasks",
  "update_record_links",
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
allow("unblock-task", "update_record_links");
allow(
  "lead-from-chat contact-from-conversation contact-from-chat new-attendee-to-contacts batch-create-contacts",
  "create_contacts",
  "create_companies",
);
allow("unnamed-customer-fact", "update_contacts");
allow("contact-rename-keep-notes", "update_contacts");
allow(
  "lead-from-chat contact-from-conversation contact-from-chat new-attendee-to-contacts contact-moved-company unnamed-customer-fact contact-left-company contact-phone wrong-app-contact contact-duplicate-cleanup chief-of-staff batch-update-contacts",
  "update_contacts",
);
allow("company-rebrand", "update_companies");
allow("create-missing-companies", "create_companies");
allow("file-log", "attach_files");
allow("file-library-move-rename file-library-organize", "create_folders", "update_file_records");
allow("file-library-organize", "update_record_links");
allow("file-overwrite-report file-library-organize file-generated-delivery", "create_files");
allow("file-generated-delivery file-record-to-message", "reply", "attach_files");
allow("chief-of-staff quiet-signals", "create_tasks", "update_record_links");
allow(
  "watch-then-narrow role-change chief-of-staff quiet-signals subscription-fatigue",
  "update_subscriptions",
);
allow(
  "stop-watching stop-watching-channel role-change chief-of-staff quiet-signals",
  "delete_subscriptions",
);
allow("role-change chief-of-staff", "update_tasks");
allow(
  "watch-project watch-channel watch-then-narrow role-engineering role-marketing role-change chief-of-staff quiet-signals",
  "create_subscriptions",
);
allow("chief-of-staff", "create_contacts", "create_companies");

export const workflowApprovals = (id: string) => approvals.get(id);
