import { partytracksSourceHeaders } from "./partytracks";
import { expect, test } from "bun:test";

test("MID source headers reject invalid JSON and oversized mappings", () => {
  expect(partytracksSourceHeaders.safeParse({ "x-substrate-media-sources": "{" }).success).toBe(
    false,
  );
  expect(
    partytracksSourceHeaders.safeParse({
      "x-substrate-media-sources": JSON.stringify(
        Object.fromEntries(Array.from({ length: 17 }, (_, i) => [`track-${i}`, "video"])),
      ),
    }).success,
  ).toBe(false);
  expect(
    partytracksSourceHeaders.safeParse({ "x-substrate-media-sources": '{"capture":"screen"}' })
      .success,
  ).toBe(true);
});
