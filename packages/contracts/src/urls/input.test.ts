import { linkMetadataInput, linkMetadataLimit } from "./input.ts";
import { expect, test } from "bun:test";

test("metadata batches accept only HTTP links and enforce the page work limit", () => {
  const href = "https://example.test/page";
  const input = {
    organizationId: "org",
    hrefs: Array.from({ length: linkMetadataLimit }, (_, i) => (i ? href : "http://example.test")),
  };
  expect(linkMetadataInput.parse(input).hrefs).toHaveLength(linkMetadataLimit);
  for (const hrefs of [["file:///etc/passwd"], [], [...input.hrefs, href]])
    expect(linkMetadataInput.safeParse({ ...input, hrefs }).success).toBe(false);
});
