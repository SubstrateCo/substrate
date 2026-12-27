import type { RunRecord } from "../runner.ts";
import { numberOnlyPatches, updatesAfterMetadata } from "./custom-data-helpers.ts";
import { expect, test } from "bun:test";

const id = crypto.randomUUID();
const field = crypto.randomUUID();
const read = {
  tool: "get_record",
  input: { recordId: id, includeMetadata: true },
  ok: true,
  bytes: 0,
  ms: 0,
};
const update = {
  tool: "update_tasks",
  input: {
    requestId: crypto.randomUUID(),
    updates: [
      {
        recordId: id,
        changes: {
          extensions: { expectedSchemaVersion: 2, expectedVersion: 3, set: { [field]: 9 } },
        },
      },
    ],
  },
  ok: true,
  bytes: 0,
  ms: 0,
};
function evidence(calls: RunRecord["turns"][number]["calls"]): RunRecord {
  return {
    scenario: "fixture",
    model: "synthetic",
    replies: [],
    questions: [],
    memory: [],
    handoffs: [],
    turns: [
      {
        status: "completed",
        envelope: "",
        text: "",
        ms: 0,
        calls,
        nativeItems: [],
        nativeFailed: [],
        permissionPrompts: [],
      },
    ],
  };
}

test("metadata reads must precede updates to the same record", () => {
  expect(updatesAfterMetadata(evidence([read, update]), id, "update_tasks")).toBe(true);
  expect(updatesAfterMetadata(evidence([update, read]), id, "update_tasks")).toBe(false);
  expect(updatesAfterMetadata(evidence([{ ...read, ok: false }, update]), id, "update_tasks")).toBe(
    false,
  );
  expect(
    updatesAfterMetadata(
      evidence([
        { ...read, input: { recordId: crypto.randomUUID(), includeMetadata: true } },
        update,
      ]),
      id,
      "update_tasks",
    ),
  ).toBe(false);
});

test("number-only edits reject clobber-and-restore even when the final patch is correct", () => {
  expect(numberOnlyPatches(evidence([read, update]), id, "update_tasks", field)).toBe(true);
  const clobber = {
    ...update,
    input: {
      ...update.input,
      updates: [
        {
          recordId: id,
          changes: { ...update.input.updates[0]!.changes, title: "temporary clobber" },
        },
      ],
    },
  };
  expect(numberOnlyPatches(evidence([read, clobber, update]), id, "update_tasks", field)).toBe(
    false,
  );
});
