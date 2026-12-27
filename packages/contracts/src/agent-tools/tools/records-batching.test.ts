import { recordTools } from "./records.ts";
import { fieldValues } from "./shared.ts";
import { expect, test } from "bun:test";

const recordId = crypto.randomUUID();
const otherRecordId = crypto.randomUUID();
const requestId = crypto.randomUUID();

test("record read callers choose one addressing form", () => {
  const schema = recordTools.get_records.input;
  expect(schema.safeParse({ recordId }).success).toBe(true);
  expect(schema.safeParse({ recordIds: [recordId, otherRecordId] }).success).toBe(true);
  expect(schema.safeParse({ recordId, recordIds: [otherRecordId] }).success).toBe(false);
  expect(schema.safeParse({}).success).toBe(false);
  expect(schema.safeParse({ recordIds: [recordId, recordId] }).success).toBe(false);
});

test("link updates check every target path for mixed add and remove intent", () => {
  const definition = recordTools.update_record_links;
  const link = { recordId, otherRecordId, linked: true };
  expect(definition.input.safeParse({ requestId, ...link, links: [link] }).success).toBe(false);
  const parsed = definition.input.parse({
    requestId,
    updates: [link, { recordId: otherRecordId, messageId: recordId, linked: false }],
  });
  expect(
    definition.targets.flatMap((target) =>
      fieldValues(parsed, target.field).map((id) => [target.access, id]),
    ),
  ).toEqual([
    ["edit", recordId],
    ["edit", otherRecordId],
    ["view", otherRecordId],
    ["message", recordId],
  ]);
});

test("access request batches do not merge single-record fields or duplicate record intent", () => {
  const schema = recordTools.request_record_access.input;
  const request = { recordId, reason: "Review" };
  expect(schema.safeParse({ requestId, records: [request] }).success).toBe(true);
  expect(schema.safeParse({ requestId, ...request, records: [request] }).success).toBe(false);
  expect(schema.safeParse({ requestId, records: [request], level: "edit" }).success).toBe(false);
  expect(schema.safeParse({ requestId, records: [request, request] }).success).toBe(false);
});

test("malformed full records cannot be silently accepted as header projections", () => {
  const header = {
    recordId,
    type: "task",
    title: "Ship",
    archived: false,
    location: otherRecordId,
    responsibleActorEntityId: null,
    createdByActorEntityId: null,
    createdAt: "2026-12-27T10:00:00.000Z",
  };
  expect(recordTools.get_records.output.safeParse(header).success).toBe(true);
  expect(
    recordTools.get_records.output.safeParse({ ...header, detail: { title: "Incomplete" } })
      .success,
  ).toBe(false);
  expect(
    recordTools.get_records.output.safeParse({
      records: [{ ...header, detail: { title: "Incomplete" } }],
    }).success,
  ).toBe(false);
});
