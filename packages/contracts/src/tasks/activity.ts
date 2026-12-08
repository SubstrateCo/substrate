import type { ActivityEventGroup } from "../activity/groups.ts";
import { taskLinkRelationLabels, taskLinkRelations } from "./links.ts";

/** What a task's activity records besides the shared record actions. */
export const taskActivityActions = [
  "status_changed",
  "assignee_changed",
  "title_changed",
  "description_changed",
  "priority_changed",
  "due_date_changed",
  "labels_changed",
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
  labels_changed: "Labels changed",
  parent_changed: "Parent changed",
  project_changed: "Project changed",
  link_added: "Link added",
  link_removed: "Link removed",
} as const satisfies Record<TaskActivityAction, string>;

/** The event group each task action belongs to, for agent subscriptions. */
export const taskActivityGroups = {
  status_changed: "progress",
  assignee_changed: "responsibility",
  title_changed: "content",
  description_changed: "content",
  priority_changed: "content",
  due_date_changed: "content",
  labels_changed: "content",
  parent_changed: "related",
  project_changed: "related",
  link_added: "related",
  link_removed: "related",
} as const satisfies Record<TaskActivityAction, ActivityEventGroup>;

/** Task fields that a field action changes, as subscription filters name them. */
export const taskFieldActivityFields = ["description", "priority", "dueDate", "labelIds"] as const;
export const taskFieldActivityLabels = {
  description: "Description",
  priority: "Priority",
  dueDate: "Due date",
  labelIds: "Labels",
} as const satisfies Record<(typeof taskFieldActivityFields)[number], string>;

/** The field each field action changes. These actions store no changed fields of their own. */
export const taskActivityActionFields = {
  title_changed: "title",
  description_changed: "description",
  priority_changed: "priority",
  due_date_changed: "dueDate",
  labels_changed: "labelIds",
} as const satisfies Partial<Record<TaskActivityAction, string>>;

/** How a task's activity names the shared record actions. */
export const taskSharedActivityLabels = {
  created: "Task created",
  archived: "Task archived",
  restored: "Task restored",
  discussion_linked: "Discussion linked",
  discussion_unlinked: "Discussion unlinked",
} as const;

/** A link action stores the task's relation as its one changed field. */
export const taskActivityFields = taskLinkRelations;
export const taskActivityFieldLabels = taskLinkRelationLabels;
