import { recordTools } from "./records.ts";
import { fieldValues } from "./shared.ts";
import { expect, test } from "bun:test";

const recordId = crypto.randomUUID();
const otherRecordId = crypto.randomUUID();
const requestId = crypto.randomUUID();

test("record read callers choose one addressing form", () => {
  const schema = recordTools.get_record.input;
  expect(schema.safeParse({ recordId }).success).toBe(true);
  expect(schema.safeParse({ recordIds: [recordId, otherRecordId] }).success).toBe(true);
  expect(schema.safeParse({ recordId, recordIds: [otherRecordId] }).success).toBe(false);
  expect(schema.safeParse({}).success).toBe(false);
  expect(schema.safeParse({ recordIds: [recordId, recordId] }).success).toBe(false);
});

test.each(["link_records", "unlink_records"] as const)(
  "%s keeps single and batch link intent separate and checks every target path",
  (tool) => {
    const definition = recordTools[tool];
    const link = { recordId, otherRecordId };
    expect(definition.input.safeParse({ requestId, ...link, links: [link] }).success).toBe(false);
    const parsed = definition.input.parse({
      requestId,
      links: [link, { recordId: otherRecordId, messageId: recordId }],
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
  },
);

test("access request batches do not merge single-record fields or duplicate record intent", () => {
  const schema = recordTools.request_access.input;
  const request = { recordId, reason: "Review" };
  expect(schema.safeParse({ requestId, requests: [request] }).success).toBe(true);
  expect(schema.safeParse({ requestId, ...request, requests: [request] }).success).toBe(false);
  expect(schema.safeParse({ requestId, requests: [request], level: "edit" }).success).toBe(false);
  expect(schema.safeParse({ requestId, requests: [request, request] }).success).toBe(false);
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
  expect(recordTools.get_record.output.safeParse(header).success).toBe(true);
  expect(
    recordTools.get_record.output.safeParse({ ...header, detail: { title: "Incomplete" } }).success,
  ).toBe(false);
  expect(
    recordTools.get_record.output.safeParse({
      records: [{ ...header, detail: { title: "Incomplete" } }],
    }).success,
  ).toBe(false);
});
