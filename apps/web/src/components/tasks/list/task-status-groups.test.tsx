import { taskStatusValues } from "@substrate/contracts/tasks";
import { standardTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import { taskDisplayFields } from "../task-fields";
import type { Task } from "../types";
import { taskStatusGroups } from "./task-status-groups";
import { expect, test } from "bun:test";

const status = taskStatusValues[0];
const task = (id: string): Task => ({
  entityId: id,
  projectEntityId: "project-1",
  title: `Task ${id}`,
  status,
  priority: "none",
  dueDate: null,
  assigneeActorEntityId: null,
  parentTaskEntityId: null,
  archivedAt: null,
  labelIds: [],
});

test("a configured task arriving before its catalog cannot be dragged or updated as a native task", () => {
  const { catalog } = standardTaskConfiguration("00000000-0000-4000-8000-000000000010");
  const configured = {
    ...task("configured"),
    variants: { catalog, revision: 2, availableStateIds: [] },
  };
  const groups = taskStatusGroups(
    [configured],
    {
      tasks: [configured],
      display: taskDisplayFields(() => true),
      cues: () => ({}),
      selectedId: null,
      onSelect: () => {},
      onStatusChange: () => {},
      statusPending: false,
    },
    () => null,
  );
  const row = groups.flatMap((group) => group.rows)[0]!;
  expect(row.props.dragDisabled).toBe(true);
  expect(row.props.onStatusChange).toBeUndefined();
});

test("a missing status keeps every task visible without offering a status drop", () => {
  const missing = task("missing");
  Reflect.deleteProperty(missing, "status");
  const completed = { ...task("done"), status: "completed" as const };
  const groups = taskStatusGroups(
    [missing, completed],
    {
      tasks: [],
      display: taskDisplayFields(() => true),
      cues: () => ({}),
      selectedId: null,
      onSelect: () => {},
      statusPending: false,
    },
    () => null,
  );
  expect(groups.map((group) => group.status)).toEqual([undefined]);
  expect(groups.flatMap((group) => group.rows.map((row) => row.props.task))).toEqual([
    missing,
    completed,
  ]);
  expect(completed.status).toBe("completed");
});

test("pendingTaskId marks only the changing task as statusPending so siblings stay memoized", () => {
  const groups = taskStatusGroups(
    [task("t1"), task("t2"), task("t3")],
    {
      tasks: [],
      display: taskDisplayFields(() => true),
      cues: () => ({}),
      selectedId: null,
      onSelect: () => {},
      statusPending: true,
      pendingTaskId: "t2",
    },
    () => null,
  );
  const group = groups.find((entry) => entry.status === status)!;
  expect(
    group.rows.map((row) => ({ id: row.props.task.entityId, pending: row.props.statusPending })),
  ).toEqual([
    { id: "t1", pending: false },
    { id: "t2", pending: true },
    { id: "t3", pending: false },
  ]);
});
