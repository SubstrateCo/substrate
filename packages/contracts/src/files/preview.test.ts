import { filePreviewKind } from "./library";
import { expect, test } from "bun:test";

test("GIF filenames identify images only when the upload type is missing or generic", () => {
  expect(filePreviewKind("", "reaction.gif")).toBe("image");
  expect(filePreviewKind("application/octet-stream", "reaction.GIF")).toBe("image");
  expect(filePreviewKind("application/octet-stream", "reaction.gif.zip")).toBe("none");
  expect(filePreviewKind("application/pdf", "reaction.gif")).toBe("none");
});

test("library preview classification keeps the text and image MIME allowlists unchanged", () => {
  for (const type of [
    "text/plain",
    "text/markdown",
    "text/csv",
    "application/json",
    "application/xml",
  ])
    expect(filePreviewKind(type)).toBe("text");
  for (const type of ["image/png", "image/jpeg", "image/webp", "image/gif"])
    expect(filePreviewKind(type)).toBe("image");
  for (const type of [
    null,
    undefined,
    "",
    "image/svg+xml",
    "image/avif",
    "application/pdf",
    "application/octet-stream",
  ])
    expect(filePreviewKind(type)).toBe("none");
});
