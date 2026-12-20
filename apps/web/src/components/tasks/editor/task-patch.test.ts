import { changedTaskFields } from "./task-patch";
import { expect, test } from "bun:test";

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
