import { compactRecordBatchResult } from "./record-batch.ts";
import { expect, test } from "bun:test";
import { z } from "zod";

test("a batch receipt cannot mix full records and compact IDs", () => {
  const output = compactRecordBatchResult(z.object({ title: z.string() }));
  const recordId = crypto.randomUUID();
  const records = [{ recordId, detail: { title: "Ship" } }];
  expect(output.safeParse({ records }).success).toBe(true);
  expect(output.safeParse({ records: [], recordIds: [recordId] }).success).toBe(true);
  expect(output.safeParse({ records, recordIds: [recordId] }).success).toBe(false);
});
