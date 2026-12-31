import type { JsonValue } from "../../json.ts";
import { fileTools } from "./files.ts";
import { recordTools } from "./records.ts";
import { fieldValues } from "./shared.ts";
import { expect, test } from "bun:test";

const recordId = crypto.randomUUID();
const attachment = { recordId, file: { type: "uploaded_file", fileId: crypto.randomUUID() } };

test("batch replay metadata checks every attachment source and saved-view review source", () => {
  const messageId = crypto.randomUUID();
  const sourceRecordId = crypto.randomUUID();
  const input: JsonValue = {
    records: [
      attachment,
      {
        recordId,
        file: { type: "message_attachment", messageId, attachmentId: crypto.randomUUID() },
      },
      { recordId, file: { type: "file_record", recordId: sourceRecordId } },
    ],
  };
  const named = fileTools.attach_files.targets.flatMap((target) =>
    fieldValues(input, target.field),
  );
  expect(named).toEqual([recordId, recordId, recordId, messageId, sourceRecordId]);
  const tableId = crypto.randomUUID();
  expect(
    recordTools.share_records.shows.flatMap((shown) =>
      fieldValues(
        {
          records: [{ review: { missing: [{ tableId }] } }],
        },
        shown.field,
      ),
    ),
  ).toEqual([tableId]);
});
