import { taskLinkRelationLabels, taskLinkRelations } from "./links.ts";

/** What a task's activity records besides the shared record actions. */
export const taskActivityActions = [
  "status_changed",
  "assignee_changed",
  "title_changed",
  "description_changed",
  "priority_changed",
  "due_date_changed",
  "parent_changed",
  "project_changed",
  /** The task's relation through the link is in `changedFields`; the other task is related. */
  "link_added",
  "link_removed",
] as const;
export type TaskActivityAction = (typeof taskActivityActions)[number];

export const taskActivityLabels = {
  status_changed: "Status changed",
  assignee_changed: "Assignee changed",
  title_changed: "Title changed",
  description_changed: "Description changed",
  priority_changed: "Priority changed",
  due_date_changed: "Due date changed",
  parent_changed: "Parent changed",
  project_changed: "Project changed",
  link_added: "Link added",
  link_removed: "Link removed",
} as const satisfies Record<TaskActivityAction, string>;

/** How a task's activity names the shared record actions. */
export const taskSharedActivityLabels = {
  created: "Task created",
  discussion_linked: "Discussion linked",
  discussion_unlinked: "Discussion unlinked",
} as const;

/** A link action stores the task's relation as its one changed field. */
export const taskActivityFields = taskLinkRelations;
export const taskActivityFieldLabels = taskLinkRelationLabels;
