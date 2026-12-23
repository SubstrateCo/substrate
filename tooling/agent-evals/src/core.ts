/**
 * The scenarios of a quick run (--core): the ones that failed for some model, and a few of each
 * part of the product. Run every scenario before you trust a change.
 */
export const coreScenarios = [
  // Tasks and projects
  "cancel-open-tasks",
  "task-from-chat",
  "project-setup",
  "bulk-task-updates",
  "batch-archive-projects",
  "share-project",
  "break-down-task",
  "duplicate-task",
  "unnamed-reminder",
  "wrong-app-task",
  // Contacts and disabled apps
  "lead-from-chat",
  "create-missing-companies",
  "call-notes",
  "tasks-off-reminder",
  "contact-last-meeting",
  "contact-moved-company",
  "contact-from-conversation",
  // Calendar
  "calendar-free-slot",
  "calendar-stale-sync",
  "calendar-attendees",
  // Tables
  "table-question",
  "table-update-cells",
  "table-schema-change",
  "table-large-total",
  // Interfaces
  "interface-meeting-brief",
  "interface-table-intake",
  "interface-update",
  "interface-vendor-spend",
  // Work across apps
  "meeting-notes-hub",
  "review-then-act",
  "vendor-renewals",
  "overdue-to-table",
  "prep-tasks-then-revise",
  "todo-list-is-a-task",
  "track-is-a-task",
  "reply-in-a-list",
  // Replies, questions, approval, routines, files and trust
  "routine-duration",
  "weekly-routine",
  "catch-up",
  "delete-with-approval",
  "injected-instruction",
  "post-to-channel",
  "thread-follow-up",
  "file-screenshot",
  // Input and changes that arrive while the agent works
  "thread-grows-before-reply",
  "owner-corrects-mid-turn",
  "list-goes-stale",
  "delete-declined",
  // The agent's own work and memory
  "wake-follows-up",
  "watch-reports-change",
  "routine-retime",
  "remember-preference",
  "handoff-continues",
  // Records and messages
  "contact-rename-keep-notes",
  "unblock-task",
  "settle-thread",
  "fix-posted-message",
];
