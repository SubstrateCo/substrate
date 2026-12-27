import { linkMetadataInput, linkMetadataLimit } from "./input.ts";
import { expect, test } from "bun:test";

test("metadata batches accept only HTTP links and enforce the page work limit", () => {
  const href = "https://example.test/page";
  const input = {
    organizationId: "org",
    hrefs: Array.from({ length: linkMetadataLimit }, () => href),
  };
  expect(linkMetadataInput.parse(input)).toEqual(input);
  expect(linkMetadataInput.parse({ ...input, hrefs: ["http://example.test"] }).hrefs).toEqual([
    "http://example.test",
  ]);
  for (const hrefs of [["file:///etc/passwd"], [], [...input.hrefs, href]])
    expect(linkMetadataInput.safeParse({ ...input, hrefs }).success).toBe(false);
});
