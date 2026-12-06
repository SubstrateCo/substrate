import { ApiError } from "@substrate/contracts/http-result";

import type { ProjectTask } from "./project-patch";
import { projectTaskState } from "./use-project-task";
import { expect, test } from "bun:test";

const task = (entityId: string, fields: Partial<ProjectTask> = {}): ProjectTask => ({
  entityId,
  projectEntityId: "project",
  parentTaskEntityId: null,
  title: entityId,
  status: "not_started",
  priority: "none",
  assigneeActorEntityId: null,
  dueDate: null,
  ...fields,
});

const open = task("open");
const archived = task("archived", { archivedAt: "2026-12-01T00:00:00.000Z" });
const detail = { tasks: [open] };
const pending = { data: undefined, isPending: true, error: null };

test("an open task comes from the project detail without its own read", () => {
  expect(projectTaskState(detail, "open", pending)).toEqual({ status: "ready", task: open });
});

test("an archived task, opened from the Archived tab or a link, loads and then opens", () => {
  // Before the fix, a task missing from the open list was unavailable at once.
  expect(projectTaskState(detail, "archived", pending)).toEqual({ status: "loading" });
  expect(
    projectTaskState(detail, "archived", { data: archived, isPending: false, error: null }),
  ).toEqual({ status: "ready", task: archived });
});

test("the task just archived from its open details stays open, now archived", () => {
  // The archive moves it out of the open list; its own read returns it archived.
  const after = { tasks: [] };
  expect(projectTaskState(after, "open", pending)).toEqual({ status: "loading" });
  const read = { ...open, archivedAt: "2026-12-02T00:00:00.000Z" };
  expect(projectTaskState(after, "open", { data: read, isPending: false, error: null })).toEqual({
    status: "ready",
    task: read,
  });
});

test("a task that is gone, or that the reader may not open, is unavailable; other failures retry", () => {
  expect(projectTaskState(detail, "gone", { data: null, isPending: false, error: null })).toEqual({
    status: "unavailable",
  });
  const denied = new ApiError("FORBIDDEN", "Access denied.", 403);
  expect(
    projectTaskState(detail, "gone", { data: undefined, isPending: false, error: denied }),
  ).toEqual({ status: "unavailable" });
  const offline = new Error("offline");
  expect(
    projectTaskState(detail, "gone", { data: undefined, isPending: false, error: offline }),
  ).toEqual({ status: "error", error: offline });
});
