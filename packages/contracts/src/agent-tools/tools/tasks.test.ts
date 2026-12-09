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
