import { createChangeBatch } from "./change-batch";
import { expect, test } from "bun:test";

test("batch ignores property and record ID order but preserves query key order", () => {
  const batch = createChangeBatch();
  const queryKey = ["org", "a", "related"];
  const recordIds = new Set(["rec-1", "rec-2"]);
  const other = { queryKey: ["org", "related", "a"], recordIds };
  const latest = { recordIds: new Set(["rec-2", "rec-1"]), queryKey };

  batch.add([{ queryKey, recordIds }, other], 1);
  batch.add([latest], 2);

  const { targets } = batch.take();
  expect(targets).toEqual([latest, other]);
  expect(targets[0]).toBe(latest);
});
