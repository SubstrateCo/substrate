import { fileIconKind, fileSize, fileType, hasThumbnail, libraryOrder } from "./presentation.ts";
import { describe, expect, test } from "bun:test";

const entry = (
  name: string,
  entityType: "file" | "file_folder" = "file",
  contentType: string | null = null,
) => ({ name, entityType, contentType });

describe("file presentation", () => {
  test("lists folders before files, each by name", () => {
    const order = libraryOrder([
      entry("b.txt"),
      entry("Zeta", "file_folder"),
      entry("a.txt"),
      entry("Alpha", "file_folder"),
    ]).map((item) => item.name);
    expect(order).toEqual(["Alpha", "Zeta", "a.txt", "b.txt"]);
  });

  test("rounds sizes up to the unit a person reads", () => {
    expect(fileSize(null)).toBe("—");
    expect(fileSize(1023)).toBe("1023 B");
    expect(fileSize(1025)).toBe("2 KiB");
    expect(fileSize(3 * 1024 * 1024 + 1)).toBe("3.0 MiB");
  });

  test("previews only the image types the server renders", () => {
    expect(hasThumbnail(entry("a.png", "file", "image/png"))).toBe(true);
    expect(hasThumbnail(entry("a.svg", "file", "image/svg+xml"))).toBe(false);
    expect(hasThumbnail(entry("Photos", "file_folder", "image/png"))).toBe(false);
  });

  test("names known media types and falls back to File", () => {
    expect(fileType(entry("a.md", "file", "text/markdown"))).toBe("Markdown");
    expect(fileType(entry("a.bin", "file", "application/octet-stream"))).toBe("File");
    expect(fileType(entry("Docs", "file_folder"))).toBe("Folder");
    expect(fileType(entry("x", "file", "toString"))).toBe("File");
  });

  test("groups icons by folder, image, text and other files", () => {
    expect(fileIconKind(entry("Docs", "file_folder"))).toBe("folder");
    expect(fileIconKind(entry("a.png", "file", "image/png"))).toBe("image");
    expect(fileIconKind(entry("a.csv", "file", "text/csv"))).toBe("text");
    expect(fileIconKind(entry("a.pdf", "file", "application/pdf"))).toBe("file");
  });
});
