import { QueryClient } from "@tanstack/react-query";

import { queryKeys } from "./keys";
import { recordTargets } from "./records/targets";
import { invalidateTargets } from "./targets";
import { expect, test } from "bun:test";

test("link metadata shares section variants without merging queries or workspaces", () => {
  const key = queryKeys.linkMetadata("workspace", "https://example.com/guide#intro");
  expect(queryKeys.linkMetadata("workspace", "https://example.com/guide#setup")).toEqual(key);
  expect(queryKeys.linkMetadata("workspace", "https://example.com/guide?v=2#intro")).not.toEqual(
    key,
  );
  expect(queryKeys.linkMetadata("other", "https://example.com/guide#intro")).not.toEqual(key);
});

test("a record discussion change also refreshes following state without touching other records", async () => {
  const client = new QueryClient();
  const following = queryKeys.recordFollowing("org", "record");
  const other = queryKeys.recordFollowing("org", "other");
  const foreign = queryKeys.recordFollowing("other-org", "record");
  for (const key of [following, other, foreign]) client.setQueryData(key, { following: false });
  try {
    await invalidateTargets(
      client,
      recordTargets("org", {
        entityType: "contact",
        entityId: "record",
        location: null,
        aspects: ["discussion"],
      }),
    );
    expect(client.getQueryState(following)?.isInvalidated).toBe(true);
    expect(client.getQueryState(other)?.isInvalidated).toBe(false);
    expect(client.getQueryState(foreign)?.isInvalidated).toBe(false);
  } finally {
    client.clear();
  }
});
