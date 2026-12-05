import { queryKeys } from "./keys";
import { expect, test } from "bun:test";

test("link metadata shares section variants without merging queries or workspaces", () => {
  const key = queryKeys.linkMetadata("workspace", "https://example.com/guide#intro");
  expect(queryKeys.linkMetadata("workspace", "https://example.com/guide#setup")).toEqual(key);
  expect(queryKeys.linkMetadata("workspace", "https://example.com/guide?v=2#intro")).not.toEqual(
    key,
  );
  expect(queryKeys.linkMetadata("other", "https://example.com/guide#intro")).not.toEqual(key);
});
