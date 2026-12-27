import type { RunRecord } from "../runner.ts";
import { numberOnlyPatches, readsMetadata, updatesAfterMetadata } from "./custom-data-helpers.ts";
import { expect, test } from "bun:test";

type Call = RunRecord["turns"][number]["calls"][number];
const id = crypto.randomUUID();
const field = crypto.randomUUID();
const read = {
  tool: "get_records",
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

test("metadata discovery accepts single and batch reads with either projection", () => {
  const targets: Call["input"][] = [{ recordId: id }, { recordIds: [crypto.randomUUID(), id] }];
  for (const projection of [undefined, "full", "header"]) {
    for (const target of targets) {
      const metadata = {
        ...read,
        input: { ...target, ...(projection && { projection }), includeMetadata: true },
      };
      expect(readsMetadata(metadata, id)).toBe(true);
      expect(updatesAfterMetadata(evidence([metadata, update]), id, "update_tasks")).toBe(true);
      expect(updatesAfterMetadata(evidence([update, metadata]), id, "update_tasks")).toBe(false);
    }
  }
});

test("unrelated, failed and invalid batch reads do not establish metadata discovery", () => {
  const cases: Call[] = [
    { ...read, tool: "get_record" },
    { ...read, input: { recordIds: [crypto.randomUUID()], includeMetadata: true } },
    { ...read, input: { recordIds: [id] } },
    { ...read, input: { recordIds: [id], includeMetadata: true }, ok: false },
    { ...read, input: { recordId: id, recordIds: [id], includeMetadata: true } },
  ];
  for (const metadata of cases) {
    expect(readsMetadata(metadata, id)).toBe(false);
    expect(updatesAfterMetadata(evidence([metadata, update]), id, "update_tasks")).toBe(false);
  }
});

test("shared patches and compact task writes retain number-only and metadata grading", () => {
  const metadata = { ...read, input: { recordIds: [id], includeMetadata: true } };
  for (const tool of ["update_tasks", "update_companies", "update_contacts"] as const) {
    const shared = {
      ...update,
      tool,
      input: {
        requestId: crypto.randomUUID(),
        recordIds: [id],
        changes: update.input.updates[0]!.changes,
        ...(tool === "update_tasks" && { returning: "ids" }),
      },
    };
    expect(updatesAfterMetadata(evidence([metadata, shared]), id, tool)).toBe(true);
    expect(numberOnlyPatches(evidence([metadata, shared]), id, tool, field)).toBe(true);
    expect(updatesAfterMetadata(evidence([shared, metadata]), id, tool)).toBe(false);
  }
});

test("contact detail and affiliation edits cannot hide inside a custom-only patch", () => {
  const clean = { ...update, tool: "update_contacts" };
  const changes: Call["input"][] = [
    { details: [{ action: "addIdentifier", type: "email", value: "changed@customer.example" }] },
    {
      affiliations: [
        { action: "setAffiliation", companyEntityId: crypto.randomUUID(), title: "Changed" },
      ],
    },
  ];
  for (const native of changes) {
    const clobber = {
      ...clean,
      input: {
        requestId: crypto.randomUUID(),
        recordIds: [id],
        changes: { ...update.input.updates[0]!.changes, ...native },
      },
    };
    expect(numberOnlyPatches(evidence([read, clobber, clean]), id, "update_contacts", field)).toBe(
      false,
    );
  }
});
