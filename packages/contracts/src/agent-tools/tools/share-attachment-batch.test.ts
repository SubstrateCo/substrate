import type { JsonValue } from "../../json.ts";
import { fileTools } from "./files.ts";
import { recordTools } from "./records.ts";
import { fieldValues } from "./shared.ts";
import { expect, test } from "bun:test";

const recordId = crypto.randomUUID();
const actorId = crypto.randomUUID();
const requestId = crypto.randomUUID();
const share = { recordId, actorId, level: "view" };
const attachment = { recordId, file: { type: "uploaded_file", fileId: crypto.randomUUID() } };

test("sharing accepts exactly one input form and rejects duplicate record-person pairs", () => {
  const schema = recordTools.share_record.input;
  expect(schema.safeParse({ requestId, ...share, shares: [share] }).success).toBe(false);
  expect(schema.safeParse({ requestId, recordId, actorId }).success).toBe(false);
  expect(
    schema.safeParse({ requestId, shares: [share, { ...share, level: "edit" }] }).success,
  ).toBe(false);
  expect(
    schema.safeParse({ requestId, shares: [share, { ...share, actorId: crypto.randomUUID() }] })
      .success,
  ).toBe(true);
});

test("attachments accept exactly one input form and reject duplicate destination-source pairs", () => {
  const schema = fileTools.attach_file.input;
  expect(schema.safeParse({ requestId, ...attachment, attachments: [attachment] }).success).toBe(
    false,
  );
  expect(schema.safeParse({ requestId, recordId }).success).toBe(false);
  expect(schema.safeParse({ requestId, attachments: [attachment, attachment] }).success).toBe(
    false,
  );
  expect(
    schema.safeParse({
      requestId,
      attachments: [attachment, { ...attachment, recordId: crypto.randomUUID() }],
    }).success,
  ).toBe(true);
});

test("batch replay metadata checks every attachment source and saved-view review source", () => {
  const messageId = crypto.randomUUID();
  const sourceRecordId = crypto.randomUUID();
  const input: JsonValue = {
    attachments: [
      attachment,
      {
        recordId,
        file: { type: "message_attachment", messageId, attachmentId: crypto.randomUUID() },
      },
      { recordId, file: { type: "file_record", recordId: sourceRecordId } },
    ],
  };
  const named = fileTools.attach_file.targets.flatMap((target) => fieldValues(input, target.field));
  expect(named).toEqual([recordId, recordId, recordId, messageId, sourceRecordId]);
  const tableId = crypto.randomUUID();
  expect(
    recordTools.share_record.shows.flatMap((shown) =>
      fieldValues(
        {
          results: [{ review: { missing: [{ tableId }] } }],
        },
        shown.field,
      ),
    ),
  ).toEqual([tableId]);
});
