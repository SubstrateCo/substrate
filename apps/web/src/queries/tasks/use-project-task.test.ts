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
const pending = { data: undefined, error: null };

test("an archived task, opened from the Archived tab or a link, loads and then opens", () => {
  expect(projectTaskState(detail, "archived", pending)).toEqual({ status: "loading" });
  expect(projectTaskState(detail, "archived", { data: archived, error: null })).toEqual({
    status: "ready",
    task: archived,
  });
});

test("a task that is gone, or that the reader may not open, is unavailable; other failures retry", () => {
  expect(projectTaskState(detail, "gone", { data: null, error: null })).toEqual({
    status: "unavailable",
  });
  const denied = new ApiError("FORBIDDEN", "Access denied.", 403);
  expect(projectTaskState(detail, "gone", { data: undefined, error: denied })).toEqual({
    status: "unavailable",
  });
  expect(projectTaskState(detail, "archived", { data: archived, error: denied })).toEqual({
    status: "unavailable",
  });
  const offline = new Error("offline");
  expect(projectTaskState(detail, "gone", { data: undefined, error: offline })).toEqual({
    status: "error",
    error: offline,
  });
  expect(projectTaskState(detail, "gone", { data: null, error: offline })).toEqual({
    status: "error",
    error: offline,
  });
  expect(projectTaskState(detail, "archived", { data: archived, error: offline })).toEqual({
    status: "ready",
    task: archived,
  });
});
