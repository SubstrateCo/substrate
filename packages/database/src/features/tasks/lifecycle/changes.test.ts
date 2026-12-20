import type { TaskRow } from "../record";
import { taskChanges, taskObjectChanges } from "./changes";
import { expect, test } from "bun:test";

const task: TaskRow = {
  organizationId: "org",
  entityId: "task",
  entityType: "task",
  projectEntityId: "project",
  parentTaskEntityId: null,
  title: "Ship",
  description: "",
  status: "not_started",
  priority: "none",
  assigneeActorEntityId: null,
  dueDate: null,
  labelIds: [],
  sourceThreadDiscussion: false,
};

test("each changed field records one activity entry, in a fixed order", () => {
  expect(
    taskChanges(task, {
      dueDate: "2026-12-01",
      priority: "high",
      description: "Details",
      title: "Ship it",
      assigneeActorEntityId: "bob",
      status: "in_progress",
    }),
  ).toEqual([
    "status_changed",
    "assignee_changed",
    "title_changed",
    "description_changed",
    "priority_changed",
    "due_date_changed",
  ]);
});

test("unchanged, omitted and whitespace-only title edits record nothing", () => {
  expect(taskChanges(task, {})).toEqual([]);
  expect(
    taskChanges(task, { title: "  Ship ", status: "not_started", assigneeActorEntityId: null }),
  ).toEqual([]);
  expect(
    taskChanges({ ...task, assigneeActorEntityId: "bob" }, { assigneeActorEntityId: null }),
  ).toEqual(["assignee_changed"]);
});

test("task object patches normalize titles, retain clears and omit native command fields", () => {
  expect(
    taskObjectChanges(
      { ...task, dueDate: "2026-12-01", description: "Original" },
      {
        title: "  Ship  ",
        description: "",
        dueDate: null,
        status: "in_progress",
        assigneeActorEntityId: "bob",
      },
    ),
  ).toEqual([
    { fieldId: "description", before: "Original", after: "" },
    { fieldId: "dueDate", before: "2026-12-01", after: null },
  ]);
  expect(taskObjectChanges(task, { title: "  Ship it  " })).toEqual([
    { fieldId: "title", before: "Ship", after: "Ship it" },
  ]);
  expect(taskObjectChanges(task, {})).toEqual([]);
});
