import { QueryClient, QueryObserver } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { invalidateFileLibrary } from "./library";
import { expect, test } from "bun:test";

test("library changes refresh files and their context without refreshing the workspace", async () => {
  const client = new QueryClient();
  const affected = [
    [...queryKeys.fileLibrary("org"), "list", {}],
    [...queryKeys.fileLibrary("org"), "record", "file"],
    [...queryKeys.fileLibrary("org"), "access", "folder"],
    queryKeys.recordAttachments("org", "task"),
    queryKeys.related("org", "task"),
    queryKeys.activity("org", "file"),
    queryKeys.messagePage("org", "conversation", ["message"]),
    queryKeys.recordLabels("org", ["file"]),
  ];
  const quiet = [
    queryKeys.notifications("org"),
    queryKeys.presence("org"),
    queryKeys.conversations("org"),
    queryKeys.project("org", "project"),
    queryKeys.crmPipeline("org"),
    queryKeys.calendar("org"),
    queryKeys.linkMetadata("org", "https://example.com"),
    queryKeys.fileLibrary("other"),
  ];
  const search = [...queryKeys.search("org"), { kind: "file", query: "" }];
  const keys = [...affected, ...quiet, search];
  const reads = keys.map(() => 0);
  const stops = keys.map((queryKey, i) => {
    const read = async () => {
      reads[i]++;
      return [];
    };
    return new QueryObserver(client, {
      queryKey,
      initialData: [],
      staleTime: Infinity,
      queryFn: () => read(),
    }).subscribe(() => {});
  });
  try {
    // Replay the previous organization-prefix invalidation on the same active cache.
    await client.invalidateQueries({ queryKey: queryKeys.organization("org") });
    expect(reads.reduce((sum, count) => sum + count, 0)).toBe(16);
    reads.fill(0);
    await invalidateFileLibrary(client, "org");
    expect(reads).toEqual([...affected.map(() => 1), ...quiet.map(() => 0), 0]);
    expect(client.getQueryState(search)?.isInvalidated).toBe(true);
  } finally {
    stops.forEach((stop) => stop());
    client.clear();
  }
});
