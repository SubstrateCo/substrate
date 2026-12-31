import { createFolder, filePreviewKind } from "./library.ts";
import { expect, test } from "bun:test";

test("file names reject paths and control characters but preserve ordinary names", () => {
  for (const name of ["../notes", "a/b", "a\\b", ".", "..", "bad\nname"])
    expect(createFolder.safeParse({ requestId: crypto.randomUUID(), name }).success).toBe(false);
  expect(
    createFolder.safeParse({ requestId: crypto.randomUUID(), name: "Product sync - December 1" })
      .success,
  ).toBe(true);
});

test.each([
  ["audio/mpeg", "audio"],
  ["audio/ogg", "audio"],
  ["video/mp4", "video"],
  ["video/webm", "video"],
] as const)("classifies %s consistently for file previews", (type, kind) => {
  expect(filePreviewKind(type)).toBe(kind);
});
