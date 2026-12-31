import { recordTools } from "./records.ts";
import { fieldValues } from "./shared.ts";
import { expect, test } from "bun:test";

const recordId = crypto.randomUUID();
const otherRecordId = crypto.randomUUID();
const requestId = crypto.randomUUID();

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
