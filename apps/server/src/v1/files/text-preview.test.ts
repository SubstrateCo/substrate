import type { ObjectStorage } from "../../storage/types";
import { textPreview } from "./text-preview";
import { expect, test } from "bun:test";

test.each([
  ["split pair", `${"a".repeat(99_999)}😀`, "a".repeat(99_999), true],
  ["retained pair", `${"a".repeat(99_998)}😀x`, `${"a".repeat(99_998)}😀`, true],
  ["exact limit", `${"a".repeat(99_998)}😀`, `${"a".repeat(99_998)}😀`, false],
  ["ASCII cutoff", "a".repeat(100_001), "a".repeat(100_000), true],
  ["short text", "Notes 😀", "Notes 😀", false],
] as const)(
  "text preview preserves Unicode at its limit: %s",
  async (_, input, text, truncated) => {
    const bytes = new TextEncoder().encode(input);
    // SAFETY: Text previews use only readHead.
    const storage = {
      readHead: async (_key: string, maxBytes: number) => ({
        bytes: bytes.slice(0, maxBytes),
        size: bytes.length,
      }),
    } as ObjectStorage;
    expect(await textPreview(storage, "objects/notes")).toEqual({ text, truncated, image: false });
  },
);
