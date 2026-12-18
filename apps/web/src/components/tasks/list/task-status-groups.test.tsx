import { taskStatusValues } from "@substrate/contracts/tasks";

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

test("pendingTaskId marks only the changing task as statusPending so siblings stay memoized", () => {
  const groups = taskStatusGroups(
    [task("t1"), task("t2"), task("t3")],
    {
      tasks: [],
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
