import { createFolder, filePreviewKind, updateFileRecord } from "./library.ts";
import { expect, test } from "bun:test";

test("file names reject paths and control characters but preserve ordinary names", () => {
  for (const name of ["../notes", "a/b", "a\\b", ".", "..", "bad\nname", "  "])
    expect(createFolder.safeParse({ requestId: crypto.randomUUID(), name }).success).toBe(false);
  expect(
    createFolder.parse({ requestId: crypto.randomUUID(), name: "  Product sync — December 1  " })
      .name,
  ).toBe("Product sync — December 1");
});

test("an update needs a change and distinguishes a root move from an omitted location", () => {
  const request = { requestId: crypto.randomUUID(), recordId: crypto.randomUUID() };
  expect(updateFileRecord.safeParse(request).success).toBe(false);
  expect(updateFileRecord.parse({ ...request, parentFolderId: null }).parentFolderId).toBeNull();
  expect(
    updateFileRecord.parse({ ...request, name: "Transcript.txt" }).parentFolderId,
  ).toBeUndefined();
});

test.each([
  ["audio/mpeg", "audio"],
  ["audio/ogg", "audio"],
  ["video/mp4", "video"],
  ["video/webm", "video"],
  ["image/svg+xml", "none"],
  ["application/octet-stream", "none"],
] as const)("classifies %s consistently for file previews", (type, kind) => {
  expect(filePreviewKind(type)).toBe(kind);
});
