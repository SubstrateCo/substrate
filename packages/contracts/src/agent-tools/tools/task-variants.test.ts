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
    taskTools.create_task.input.parse({
      requestId: crypto.randomUUID(),
      projectId: crypto.randomUUID(),
      title: "Review",
      ...changes,
    }),
  ).toMatchObject(changes);
  const taskId = crypto.randomUUID();
  expect(
    taskTools.update_task.input.parse({ requestId: crypto.randomUUID(), taskId, changes }).changes,
  ).toEqual(changes);
  expect(
    taskTools.update_tasks.input.parse({
      requestId: crypto.randomUUID(),
      updates: [{ taskId, changes }],
    }).updates,
  ).toEqual([{ taskId, changes }]);
});

test("task variant writes require both revision guards and reject unknown fields", () => {
  const input = {
    requestId: crypto.randomUUID(),
    taskId: crypto.randomUUID(),
  };
  for (const invalid of [
    { variantId: variant.variantId, expectedRevision: 2 },
    { stateId: variant.stateId, expectedVersion: 1 },
    { ...variant, expectedVersion: -1 },
    { ...variant, expectedRevision: 1.5 },
    { ...variant, ignored: true },
  ]) {
    expect(
      taskTools.update_task.input.safeParse({ ...input, changes: { variant: invalid } }).success,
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
