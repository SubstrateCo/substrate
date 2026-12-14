import { filePreviewKind } from "./library";
import { isMarkdownFile } from "./markdown";
import { expect, test } from "bun:test";

test("Markdown previews recognize generic uploads without overriding explicit binary types", () => {
  for (const type of ["text/markdown", "text/x-markdown", "text/markdown; charset=utf-8"])
    expect(isMarkdownFile(type, "notes")).toBe(true);
  for (const name of ["README.MD", "notes.markdown"]) {
    for (const type of ["", "application/octet-stream", "text/plain"]) {
      expect(isMarkdownFile(type, name)).toBe(true);
      expect(filePreviewKind(type, name)).toBe("text");
    }
    expect(isMarkdownFile("application/pdf", name)).toBe(false);
  }
  expect(isMarkdownFile("application/octet-stream", "notes.md.zip")).toBe(false);
});

test("Files recognizes common video extensions without overriding explicit types", () => {
  expect(filePreviewKind("application/octet-stream", "recording.MP4")).toBe("video");
  expect(filePreviewKind("", "recording.webm")).toBe("video");
  expect(filePreviewKind("application/pdf", "recording.mp4")).toBe("none");
  expect(filePreviewKind("application/octet-stream", "recording.mp4.zip")).toBe("none");
});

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
