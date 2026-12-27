import { changedTaskFields, newTaskFields } from "./task-patch";
import { expect, test } from "bun:test";

test("unconfigured task creation keeps native defaults and a board's initial status", () => {
  const draft = {
    title: "Title-only work",
    labelIds: [],
    description: "",
    status: "not_started" as const,
    priority: "none" as const,
    dueDate: null,
    assigneeActorEntityId: null,
  };
  expect(newTaskFields(draft, () => true)).toEqual(draft);
  expect(newTaskFields({ ...draft, status: "in_progress" }, () => true)).toEqual({
    ...draft,
    status: "in_progress",
  });
  expect(newTaskFields(draft, () => true, true)).toEqual({
    title: draft.title,
    labelIds: [],
    description: "",
    priority: "none",
    dueDate: null,
    assigneeActorEntityId: null,
  });
});

test("unrelated task changes leave omitted and restricted relation values untouched", () => {
  const task = {
    entityId: "task",
    projectEntityId: "project",
    parentTaskEntityId: null,
    title: "Before",
    description: "",
    status: "not_started" as const,
    priority: "none" as const,
    dueDate: null,
    assigneeActorEntityId: null,
    extensions: { schemaVersion: 7, version: 3, values: { visible: ["one"] } },
  };
  expect(changedTaskFields(task, { ...task, title: "After" })).toEqual({ title: "After" });
});

test("creation omits retired defaults and blocks a newly unavailable edit without clearing it", () => {
  const draft = {
    title: "Task",
    description: "",
    status: "not_started" as const,
    priority: "none" as const,
    dueDate: null,
    assigneeActorEntityId: null,
    labelIds: ["bug"],
  };
  const allowed = (id: string) => id === "title";
  expect(newTaskFields(draft, allowed)).toEqual({ title: "Task", labelIds: ["bug"] });
  const edited = { ...draft, priority: "high" as const };
  expect(newTaskFields(edited, allowed)).toBeUndefined();
  expect(newTaskFields(edited, () => true)).toEqual(edited);
});

test("task saves send only edited fields, including explicit clears", () => {
  const current = {
    title: "Task",
    description: "Notes",
    status: "not_started" as const,
    priority: "none" as const,
    assigneeActorEntityId: "actor",
    dueDate: "2026-12-01",
  };
  expect(changedTaskFields(current, { ...current, title: "Renamed" })).toEqual({
    title: "Renamed",
  });
  expect(changedTaskFields(current, { title: current.title, description: "" })).toEqual({
    description: "",
  });
  expect(changedTaskFields(current, current)).toEqual({});
});

test("title and description saves omit configured and restricted fields", () => {
  const current = {
    title: "Task",
    description: "",
    status: "not_started" as const,
    priority: "none" as const,
    assigneeActorEntityId: null,
    dueDate: null,
  };
  const variant = { stateId: "state", expectedRevision: 3, expectedVersion: 2 };
  const extensions = {
    expectedSchemaVersion: 4,
    expectedVersion: 1,
    set: { estimate: 0 },
    clear: ["notes"],
  };
  const draft = { ...current, title: "Renamed", variant, extensions };
  expect(changedTaskFields(current, draft)).toEqual({ title: "Renamed" });
});
