import { fieldValues, type ToolTarget } from "./shared.ts";
import { taskTools } from "./tasks.ts";
import { expect, test } from "bun:test";

test("bulk task input rejects empty, oversized, duplicate and empty-patch batches", () => {
  const requestId = crypto.randomUUID();
  const update = () => ({
    taskId: crypto.randomUUID(),
    changes: { dueDate: "2026-12-11" },
  });
  const repeated = update();
  for (const updates of [
    [],
    Array.from({ length: 101 }, update),
    [repeated, repeated],
    [{ taskId: crypto.randomUUID(), changes: {} }],
  ])
    expect(taskTools.update_tasks.input.safeParse({ requestId, updates }).success).toBe(false);
});

test("single and batch task updates preserve explicit clears", () => {
  const requestId = crypto.randomUUID();
  const taskId = crypto.randomUUID();
  const changes = { title: "  Ship it  ", assigneeActorId: null, dueDate: null, labelIds: [] };
  const single = taskTools.update_task.input.parse({ requestId, taskId, changes });
  const batch = taskTools.update_tasks.input.parse({
    requestId,
    updates: [{ taskId, changes }],
  });
  expect(single.changes).toEqual({
    title: "Ship it",
    assigneeActorId: null,
    dueDate: null,
    labelIds: [],
  });
  expect(batch.updates).toEqual([{ taskId, changes: single.changes }]);
});

test("batch task targets retain single-update move access and replay rules", () => {
  const updates = [
    {
      taskId: crypto.randomUUID(),
      changes: { projectId: crypto.randomUUID(), parentTaskId: crypto.randomUUID() },
    },
    { taskId: crypto.randomUUID(), changes: { parentTaskId: null } },
  ];
  const targets: readonly ToolTarget[] = taskTools.update_tasks.targets;
  expect(new Set(targets.flatMap(({ field }) => fieldValues({ updates }, field)))).toEqual(
    new Set([
      ...updates.map(({ taskId }) => taskId),
      updates[0]!.changes.projectId!,
      updates[0]!.changes.parentTaskId!,
    ]),
  );
  const replay = targets.flatMap(({ field, replay }) =>
    replay === false ? [] : fieldValues({ updates }, field),
  );
  expect(replay).toEqual(updates.map(({ taskId }) => taskId));
});
