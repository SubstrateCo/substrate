import { previewObjectKey } from "@substrate/database/storage";

import { createFileDeletionService } from "./deletion";
import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";

test("deletion acknowledges only originals whose preview was also removed", async () => {
  const forgotten: string[][] = [];
  const requested: string[][] = [];
  const deletion = createFileDeletionService({
    storage: {
      removeMany: async (keys) => {
        requested.push(keys);
        return [
          "done",
          previewObjectKey("done"),
          "original-only",
          previewObjectKey("preview-only"),
        ];
      },
    },
    repository: {
      forgetCandidates: async (keys) => {
        forgotten.push(keys);
      },
    },
  });
  expect(await deletion.remove(["done", "original-only", "preview-only"])).toEqual(["done"]);
  expect(forgotten).toEqual([["done"]]);
  expect(requested).toEqual([
    ["done", "original-only", "preview-only"].flatMap((key) => [key, previewObjectKey(key)]),
  ]);
});

test("a failed deletion retains candidates for retry", async () => {
  const candidates = new Set(["file"]);
  let fail = true;
  const deletion = createFileDeletionService({
    storage: {
      removeMany: async (keys) => {
        if (fail) throw new Error("Storage unavailable.");
        return keys;
      },
    },
    repository: {
      forgetCandidates: async (keys) => {
        for (const key of keys) candidates.delete(key);
      },
    },
  });
  await rejects(deletion.remove(["file"]), { message: "Storage unavailable." });
  expect([...candidates]).toEqual(["file"]);
  fail = false;
  expect(await deletion.remove(["file"])).toEqual(["file"]);
  expect(candidates.size).toBe(0);
});
