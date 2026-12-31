import { createFolder, filePreviewKind, updateFileRecord } from "./library.ts";
import { expect, test } from "bun:test";

test("file names reject paths and control characters but preserve ordinary names", () => {
  for (const name of ["../notes", "a/b", "a\\b", ".", "..", "bad\nname"])
    expect(createFolder.safeParse({ requestId: crypto.randomUUID(), name }).success).toBe(false);
  expect(
    createFolder.safeParse({ requestId: crypto.randomUUID(), name: "Product sync - December 1" })
      .success,
  ).toBe(true);
});

test("a move to the root counts as a change on its own", () => {
  const request = { requestId: crypto.randomUUID(), recordId: crypto.randomUUID() };
  expect(updateFileRecord.safeParse(request).success).toBe(false);
  expect(updateFileRecord.safeParse({ ...request, parentFolderId: null }).success).toBe(true);
});

test.each([
  ["audio/mpeg", "audio"],
  ["audio/ogg", "audio"],
  ["video/mp4", "video"],
  ["video/webm", "video"],
] as const)("classifies %s consistently for file previews", (type, kind) => {
  expect(filePreviewKind(type)).toBe(kind);
});
