import type { StorageObjectKey } from "@substrate/contracts/files/object-keys";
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
          "objects/done",
          previewObjectKey("objects/done"),
          "objects/original-only",
          previewObjectKey("objects/preview-only"),
        ];
      },
    },
    repository: {
      forgetCandidates: async (keys) => {
        forgotten.push(keys);
      },
    },
  });
  expect(
    await deletion.remove(["objects/done", "objects/original-only", "objects/preview-only"]),
  ).toEqual(["objects/done"]);
  expect(forgotten).toEqual([["objects/done"]]);
  expect(requested).toEqual([
    (
      ["objects/done", "objects/original-only", "objects/preview-only"] satisfies StorageObjectKey[]
    ).flatMap((key) => [key, previewObjectKey(key)]),
  ]);
});

test("a failed deletion retains candidates for retry", async () => {
  const candidates = new Set(["objects/file"]);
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
  await rejects(deletion.remove(["objects/file"]), { message: "Storage unavailable." });
  expect([...candidates]).toEqual(["objects/file"]);
  fail = false;
  expect(await deletion.remove(["objects/file"])).toEqual(["objects/file"]);
  expect(candidates.size).toBe(0);
});
