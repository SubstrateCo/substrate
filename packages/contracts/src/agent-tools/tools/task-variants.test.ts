import { recordMetadata } from "./object-metadata.ts";
import { taskTools } from "./tasks.ts";
import { expect, test } from "bun:test";

const variant = {
  variantId: crypto.randomUUID(),
  stateId: crypto.randomUUID(),
  expectedRevision: 2,
  expectedVersion: 1,
};
const extensions = { expectedSchemaVersion: 3, expectedVersion: 4, set: {} };

test("task writes preserve versioned variant and scalar extension inputs", () => {
  const changes = { variant, extensions };
  expect(
    taskTools.create_tasks.input.parse({
      requestId: crypto.randomUUID(),
      records: [{ projectId: crypto.randomUUID(), title: "Review", ...changes }],
    }).records[0],
  ).toMatchObject(changes);
  const recordId = crypto.randomUUID();
  expect(
    taskTools.update_tasks.input.parse({
      requestId: crypto.randomUUID(),
      updates: [{ recordId, changes }],
    }).updates,
  ).toEqual([{ recordId, changes }]);
});

test("task variant writes require both revision guards and reject unknown fields", () => {
  const input = {
    requestId: crypto.randomUUID(),
  };
  for (const invalid of [
    { variantId: variant.variantId, expectedRevision: 2 },
    { stateId: variant.stateId, expectedVersion: 1 },
    { ...variant, expectedVersion: -1 },
    { ...variant, expectedRevision: 1.5 },
    { ...variant, ignored: true },
  ]) {
    expect(
      taskTools.update_tasks.input.safeParse({
        ...input,
        updates: [{ recordId: crypto.randomUUID(), changes: { variant: invalid } }],
      }).success,
    ).toBe(false);
  }
});

test("task batch results retain scalar values and versions inside each detail", () => {
  const recordId = crypto.randomUUID();
  const values = { [crypto.randomUUID()]: "Review" };
  const detail = {
    id: recordId,
    title: "Review",
    description: "",
    labels: [],
    status: "not_started",
    priority: "none",
    assignee: null,
    dueDate: null,
    project: { id: crypto.randomUUID(), name: "Launch" },
    parent: null,
    subtaskCount: 0,
    source: null,
    attachments: [],
    sourceAttachments: [],
    discussionConversationId: null,
    links: [],
    linked: { records: [], recordCount: 0, messages: [], messageCount: 0 },
    createdAt: "2026-12-11T00:00:00.000Z",
    updatedAt: "2026-12-11T00:00:00.000Z",
    extensions: { schemaVersion: 3, version: 5, values },
  };
  for (const tool of [taskTools.create_tasks, taskTools.update_tasks]) {
    const result = tool.output.parse({ records: [{ recordId, detail }] });
    expect(result.records[0]!.recordId).toBe(recordId);
    expect(result.records[0]!.detail.extensions).toEqual(detail.extensions);
    const { extensions: _, ...plain } = detail;
    expect(
      tool.output.parse({ records: [{ recordId, detail: plain }] }).records[0]!.detail,
    ).not.toHaveProperty("extensions");
    for (const extensions of [
      { ...detail.extensions, schemaVersion: -1 },
      { ...detail.extensions, version: -1 },
      {
        ...detail.extensions,
        values: { [crypto.randomUUID()]: [{ entityType: "task", entityId: recordId }] },
      },
    ])
      expect(
        tool.output.safeParse({ records: [{ recordId, detail: { ...plain, extensions } }] })
          .success,
      ).toBe(false);
  }
});

test("record metadata preserves variant catalogs and record selections", () => {
  const metadata = {
    catalog: {
      defaultVariantId: variant.variantId,
      variants: [
        { id: variant.variantId, name: "Review", fields: [], lifecycleId: crypto.randomUUID() },
      ],
      lifecycles: [],
    },
    revision: 2,
    selection: {
      variantId: variant.variantId,
      stateId: variant.stateId,
      revision: 2,
      version: 1,
    },
    availableStateIds: [variant.stateId],
  };
  expect(recordMetadata.parse({ objects: [], variants: metadata }).variants).toEqual(metadata);
  expect(recordMetadata.parse({ objects: [] })).not.toHaveProperty("variants");
});
