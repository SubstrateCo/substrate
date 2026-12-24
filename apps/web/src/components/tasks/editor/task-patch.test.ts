import { changedTaskFields, newTaskFields } from "./task-patch";
import { expect, test } from "bun:test";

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
  expect(
    changedTaskFields(current, { ...current, assigneeActorEntityId: null, dueDate: null }),
  ).toEqual({ assigneeActorEntityId: null, dueDate: null });
  expect(changedTaskFields(current, current)).toEqual({});
});

test("task saves carry configured state and scalar writes without replacing untouched fields", () => {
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
  expect(changedTaskFields(current, { ...current, variant, extensions })).toEqual({
    variant,
    extensions,
  });
});
