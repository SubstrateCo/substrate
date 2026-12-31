import { filePreviewKind } from "./library.ts";
import { expect, test } from "bun:test";

test.each([
  ["audio/mpeg", "audio"],
  ["audio/ogg", "audio"],
  ["video/mp4", "video"],
  ["video/webm", "video"],
] as const)("classifies %s consistently for file previews", (type, kind) => {
  expect(filePreviewKind(type)).toBe(kind);
});
