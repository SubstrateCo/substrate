import { standardTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import type { Task } from "../types";
import {
  configuredTask,
  configuredTaskGroups,
  missingTaskFields,
  quickCompletion,
  requiredTaskFieldIds,
  taskForView,
  taskStateWrite,
  taskTypeGroups,
  variantDefaults,
} from "./task-runtime";
import { expect, test } from "bun:test";

const projectId = "00000000-0000-4000-8000-000000000010";

test("tasks without published configuration need no variant defaults or required fields", () => {
  const { task, completed } = fixture();
  task.variants!.revision = 0;
  expect(configuredTask()).toBe(false);
  expect(configuredTask(task.variants)).toBe(false);
  expect(taskStateWrite(task, completed.id)).toBeUndefined();
  expect(variantDefaults()).toEqual({});
  expect(missingTaskFields(undefined, undefined, undefined, {})).toEqual([]);
});

function fixture() {
  const configuration = standardTaskConfiguration(projectId);
  configuration.revision = 3;
  configuration.catalogRevision = 3;
  const lifecycle = configuration.catalog.lifecycles[0]!;
  const variant = configuration.catalog.variants[0]!;
  const initial = lifecycle.states[0]!;
  const completed = lifecycle.states.find((state) => state.category === "completed")!;
  const task: Task = {
    entityId: "task",
    projectEntityId: projectId,
    parentTaskEntityId: null,
    title: "Task",
    status: "not_started",
    priority: "none",
    assigneeActorEntityId: null,
    dueDate: null,
    variants: {
      catalog: configuration.catalog,
      revision: 3,
      selection: { variantId: variant.id, stateId: initial.id, revision: 3, version: 8 },
      availableStateIds: [initial.id, completed.id],
    },
    extensions: { schemaVersion: 2, version: 1, values: {} },
  };
  return { configuration, lifecycle, variant, initial, completed, task };
}

test("a stale workflow cannot supply names or actions while the task remains visible", () => {
  const { task, configuration, completed } = fixture();
  const stale = taskForView(task, configuration.catalogRevision + 1);
  expect(stale.variants).toBeUndefined();
  expect(taskStateWrite(stale, completed.id)).toBeUndefined();
  expect(
    configuredTaskGroups(configuration, [stale]).find((group) => group.id === "unconfigured")
      ?.tasks,
  ).toEqual([stale]);
  expect(
    taskStateWrite(taskForView(task, configuration.catalogRevision), completed.id)?.stateId,
  ).toBe(completed.id);
});

test.each([12, 36])("grouping resolves state once per task across %i states", (size) => {
  const { configuration, task, lifecycle, initial } = fixture();
  lifecycle.states = Array.from({ length: size }, (_, i) => ({ ...initial, id: String(i) }));
  let reads = 0;
  const tasks = lifecycle.states.map((state) => ({
    ...task,
    entityId: state.id,
    variants: {
      ...task.variants!,
      selection: {
        ...task.variants!.selection!,
        get stateId() {
          reads++;
          return state.id;
        },
      },
    },
  }));
  const groups = configuredTaskGroups(configuration, tasks);
  expect(groups.map((group) => group.tasks.map((item) => item.entityId))).toEqual(
    tasks.map((item) => [item.entityId]),
  );
  expect(reads).toBeLessThanOrEqual(size);
});

test("type groups retain tasks whose variant is absent from the current catalog", () => {
  const { configuration, task } = fixture();
  const other = { ...task, entityId: "other", variants: undefined };
  const groups = taskTypeGroups(configuration, [task, other]);
  expect(groups.map((group) => [group.name, group.tasks.map((item) => item.entityId)])).toEqual([
    ["Task", ["task"]],
    ["Other tasks", ["other"]],
  ]);
});

test("configured task transitions use record versions and reject unavailable and retired states", () => {
  const { task, completed, lifecycle } = fixture();
  expect(taskStateWrite(task, completed.id)).toEqual({
    stateId: completed.id,
    expectedRevision: 3,
    expectedVersion: 8,
  });
  expect(taskStateWrite(task, lifecycle.states[1]!.id)).toBeUndefined();
  completed.retired = true;
  expect(taskStateWrite(task, completed.id)).toBeUndefined();
});

test("quick completion resolves the task variant once across completion candidates", () => {
  const { task, variant, lifecycle, completed } = fixture();
  const blocked = { ...completed, id: "blocked", requiredFieldIds: ["estimate"] };
  lifecycle.states.unshift(blocked);
  task.variants!.availableStateIds.push(blocked.id);
  let reads = 0;
  task.variants!.selection = {
    ...task.variants!.selection!,
    get variantId() {
      reads++;
      return variant.id;
    },
  };
  expect(quickCompletion(task)?.id).toBe(completed.id);
  expect(reads).toBeLessThanOrEqual(1);
});

test("configured task completion and drag require state and transition fields without rejecting false or zero", () => {
  const { task, completed, initial, lifecycle } = fixture();
  completed.requiredFieldIds = ["estimate"];
  lifecycle.transitions = [{ from: initial.id, to: completed.id, requiredFieldIds: ["reviewed"] }];
  expect(quickCompletion(task)).toBeUndefined();
  task.extensions!.values.estimate = 0;
  expect(taskStateWrite(task, completed.id)).toBeUndefined();
  task.extensions!.values.reviewed = false;
  expect(quickCompletion(task)?.id).toBe(completed.id);
});

test("configured task defaults satisfy required scalar fields and selected state requirements", () => {
  const { variant, lifecycle, initial } = fixture();
  variant.fields = [
    { fieldId: "estimate", defaultValue: 0, required: true },
    { fieldId: "reviewed", defaultValue: false, required: true },
    { fieldId: "summary", required: true },
  ];
  initial.requiredFieldIds = ["notes"];
  const defaults = variantDefaults(variant);
  expect(defaults).toEqual({ estimate: 0, reviewed: false });
  expect(missingTaskFields(variant, lifecycle, initial.id, defaults)).toEqual(["summary", "notes"]);
  expect(
    missingTaskFields(variant, lifecycle, initial.id, {
      ...defaults,
      summary: "Ready",
      notes: "Done",
    }),
  ).toEqual([]);
});

test("creation and transitions combine type and state requirements, but only transitions require edge fields", () => {
  const { task, variant, lifecycle, initial, completed } = fixture();
  variant.fields = [{ fieldId: "summary", required: true }, { fieldId: "optional" }];
  completed.requiredFieldIds = ["summary", "resolution"];
  lifecycle.transitions = [
    { from: initial.id, to: completed.id, requiredFieldIds: ["resolution", "approved"] },
    { from: completed.id, to: initial.id, requiredFieldIds: ["reverseOnly"] },
  ];

  expect(requiredTaskFieldIds(variant, lifecycle, completed.id, initial.id)).toEqual([
    "summary",
    "resolution",
    "approved",
  ]);
  expect(missingTaskFields(variant, lifecycle, completed.id, {})).toEqual([
    "summary",
    "resolution",
  ]);
  const values = { summary: "Ready", resolution: "Fixed" };
  expect(missingTaskFields(variant, lifecycle, completed.id, values)).toEqual([]);
  task.extensions!.values = values;
  expect(taskStateWrite(task, completed.id)).toBeUndefined();
  task.extensions!.values.approved = false;
  expect(taskStateWrite(task, completed.id)).toEqual({
    stateId: completed.id,
    expectedRevision: 3,
    expectedVersion: 8,
  });
});

test("configured task groups use state identity rather than native category and keep retired occupied states", () => {
  const { configuration, task, initial, lifecycle } = fixture();
  const second = { ...initial, id: "00000000-0000-4000-8000-000000000090", name: "Ready" };
  lifecycle.states.push(second);
  initial.retired = true;
  const groups = configuredTaskGroups(configuration, [task]);
  expect(
    groups.find((group) => group.id === initial.id)?.tasks.map((task) => task.entityId),
  ).toEqual(["task"]);
  expect(groups.find((group) => group.id === second.id)?.tasks).toEqual([]);
});
