import { fieldValues, type ToolTarget } from "./shared.ts";
import { taskTools } from "./tasks.ts";
import { expect, test } from "bun:test";

test("task replay collects project IDs without reading unrelated task fields", () => {
  let reads = 0;
  const records = Array.from({ length: 100 }, (_, index) => ({
    detail: {
      project: { id: `project-${index}` },
      get description() {
        reads++;
        return "Unrelated task description";
      },
    },
  }));
  const ids = taskTools.create_tasks.shows.flatMap(({ field }) => fieldValues({ records }, field));
  expect(ids).toEqual(records.map(({ detail }) => detail.project.id));
  expect(reads).toBe(0);
});

test("a shared patch checks every task and destination, with no ambiguous second patch", () => {
  const recordIds = [crypto.randomUUID(), crypto.randomUUID()];
  const projectId = crypto.randomUUID();
  const input = {
    requestId: crypto.randomUUID(),
    recordIds,
    changes: { projectId, dueDate: null },
  };
  const tool = taskTools.update_tasks;
  const normalized = tool.input.parse(input);
  expect(normalized.updates).toEqual(
    recordIds.map((recordId) => ({ recordId, changes: input.changes })),
  );
  expect(new Set(tool.targets.flatMap(({ field }) => fieldValues(normalized, field)))).toEqual(
    new Set([...recordIds, projectId]),
  );
  for (const invalid of [
    { ...input, changes: {} },
    { ...input, recordIds: [...recordIds, recordIds[0]] },
    { ...input, updates: normalized.updates },
    { ...input, changes: undefined },
    { ...input, recordIds: undefined },
  ])
    expect(tool.input.safeParse(invalid).success).toBe(false);
});

test("bulk task input rejects empty, oversized, duplicate and empty-patch batches", () => {
  const requestId = crypto.randomUUID();
  const update = () => ({
    recordId: crypto.randomUUID(),
    changes: { dueDate: "2026-12-11" },
  });
  const repeated = update();
  for (const updates of [
    [],
    Array.from({ length: 101 }, update),
    [repeated, repeated],
    [{ recordId: crypto.randomUUID(), changes: {} }],
  ])
    expect(taskTools.update_tasks.input.safeParse({ requestId, updates }).success).toBe(false);
});

test("batch task targets retain single-update move access and replay rules", () => {
  const updates = [
    {
      recordId: crypto.randomUUID(),
      changes: { projectId: crypto.randomUUID(), parentTaskId: crypto.randomUUID() },
    },
    { recordId: crypto.randomUUID(), changes: { parentTaskId: null } },
  ];
  const targets: readonly ToolTarget[] = taskTools.update_tasks.targets;
  expect(new Set(targets.flatMap(({ field }) => fieldValues({ updates }, field)))).toEqual(
    new Set([
      ...updates.map(({ recordId }) => recordId),
      updates[0]!.changes.projectId!,
      updates[0]!.changes.parentTaskId!,
    ]),
  );
  const replay = targets.flatMap(({ field, replay }) =>
    replay === false ? [] : fieldValues({ updates }, field),
  );
  expect(replay).toEqual(updates.map(({ recordId }) => recordId));
});

test("project and task writes require bounded batches and reject per-record request IDs", () => {
  const requestId = crypto.randomUUID();
  for (const [tool, record] of [
    [taskTools.create_projects, { name: "Launch" }],
    [taskTools.create_tasks, { projectId: crypto.randomUUID(), title: "Ship it" }],
  ] as const) {
    for (const records of [[], Array.from({ length: 101 }, () => record)])
      expect(tool.input.safeParse({ requestId, records }).success).toBe(false);
    expect(tool.input.safeParse({ requestId, records: [{ ...record, requestId }] }).success).toBe(
      false,
    );
  }
  const update = { recordId: crypto.randomUUID(), changes: { name: "Next" } };
  for (const updates of [
    [],
    Array.from({ length: 101 }, () => ({ ...update, recordId: crypto.randomUUID() })),
    [update, update],
    [{ ...update, changes: {} }],
  ])
    expect(taskTools.update_projects.input.safeParse({ requestId, updates }).success).toBe(false);
});

test("batch task create declarations cover every source and nested output project", () => {
  const record = {
    projectId: crypto.randomUUID(),
    parentTaskId: crypto.randomUUID(),
    sourceMessageId: crypto.randomUUID(),
    sourceRecordId: crypto.randomUUID(),
  };
  const targets: readonly ToolTarget[] = taskTools.create_tasks.targets;
  expect(targets.flatMap(({ field }) => fieldValues({ records: [record] }, field))).toEqual(
    Object.values(record),
  );
  expect(
    targets.flatMap(({ field, replay }) =>
      replay === false ? [] : fieldValues({ records: [record] }, field),
    ),
  ).toEqual([record.sourceMessageId]);
  expect(taskTools.create_tasks.creates).toEqual({
    field: "records[].recordId",
    compactField: "recordIds[]",
    type: "task",
  });
  expect(taskTools.create_projects.creates).toEqual({
    field: "records[].recordId",
    compactField: "recordIds[]",
    type: "project",
  });
  const result = {
    records: [{ recordId: crypto.randomUUID(), detail: { project: { id: record.projectId } } }],
  };
  for (const tool of [taskTools.create_tasks, taskTools.update_tasks])
    expect(tool.shows.flatMap(({ field }) => fieldValues(result, field))).toEqual([
      record.projectId,
    ]);
  expect(taskTools.update_projects.targets).toEqual([
    { field: "updates[].recordId", access: "edit", type: "project" },
  ]);
});
