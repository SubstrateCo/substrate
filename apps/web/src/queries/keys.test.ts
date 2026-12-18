import { QueryClient } from "@tanstack/react-query";

import { isHarnessKey, queryKeys, userKeyOrganization } from "./keys";
import { privateQueries } from "./realtime/access/private-access";
import { createChangeBatch } from "./realtime/refresh/change-batch";
import { recordTargets } from "./records/targets";
import { invalidateTargets } from "./targets";
import { expect, spyOn, test } from "bun:test";

test("classifying a cache for refresh does not rebuild harness prefixes for each entry", () => {
  const keys = [
    queryKeys.harnessModels("viewer", "org", "codex"),
    queryKeys.harnessSignIn("viewer", "org", "login"),
    queryKeys.harnessModels("other", "org", "codex"),
    queryKeys.agentWork("viewer", "org"),
    ...Array.from({ length: 100 }, (_, i) => queryKeys.project("org", String(i))),
  ];
  const prefixes = spyOn(queryKeys, "user");
  try {
    expect(keys.filter((key) => isHarnessKey(key, "viewer"))).toEqual(keys.slice(0, 2));
    expect(prefixes.mock.calls.length).toBeLessThanOrEqual(6);
  } finally {
    prefixes.mockRestore();
  }
});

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

test("attentionFocus belongs to its organization for private-access checks and purges", () => {
  const key = queryKeys.attentionFocus("viewer", "org-a");
  expect(userKeyOrganization(key, "viewer")).toBe("org-a");
  expect(privateQueries("org-a", "viewer")({ queryKey: key })).toBe(true);
  expect(privateQueries("org-b", "viewer")({ queryKey: key })).toBe(false);
});

test("change batch keeps distinct recordIds Sets separate and tracks route-only pending work", () => {
  const batch = createChangeBatch();
  batch.add([{ queryKey: ["org", "a", "related"], recordIds: new Set(["rec-1"]) }], 1);
  batch.add([{ queryKey: ["org", "a", "related"], recordIds: new Set(["rec-2"]) }], 2);
  expect(batch.size).toBe(2);
  const taken = batch.take();
  expect(taken.targets.map((target) => [...(target.recordIds ?? [])])).toEqual([
    ["rec-1"],
    ["rec-2"],
  ]);

  batch.add([], 3, true);
  expect(batch.size).toBe(0);
  expect(batch.hasPending).toBe(true);
  expect(batch.take()).toEqual({ targets: [], route: true, since: 3 });
  expect(batch.hasPending).toBe(false);
});
