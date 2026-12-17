import { QueryClient, QueryObserver, type QueryKey } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { invalidateFileLibrary } from "./library";
import { expect, test } from "bun:test";

test("a library write refreshes the library and the records it touched, not the workspace", async () => {
  const client = new QueryClient();
  const affected: QueryKey[] = [
    [...queryKeys.fileLibrary("org"), "list", {}],
    [...queryKeys.fileLibrary("org"), "record", "file"],
    [...queryKeys.fileLibrary("org"), "preview", "file"],
    [...queryKeys.fileLibrary("org"), "access", "folder"],
    queryKeys.related("org", "file"),
    queryKeys.activity("org", "file"),
    queryKeys.recordAttachments("org", "task"),
  ];
  const quiet: QueryKey[] = [
    [...queryKeys.fileLibrary("org"), "preview", "other-file"],
    [...queryKeys.fileLibrary("other"), "preview", "file"],
    queryKeys.recordAttachments("org", "other-task"),
    queryKeys.related("org", "other-task"),
    queryKeys.activity("org", "other-task"),
    queryKeys.notifications("org"),
    queryKeys.conversations("org"),
    queryKeys.fileLibrary("other"),
  ];
  const search = [...queryKeys.search("org"), { kind: "file", query: "" }];
  const keys = [...affected, ...quiet, search];
  const reads = keys.map(() => 0);
  const stops = keys.map((queryKey, i) => {
    const read = async () => {
      reads[i]!++;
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
    await invalidateFileLibrary(client, "org", { recordIds: ["file", "task"] });
    expect(reads).toEqual([...affected.map(() => 1), ...quiet.map(() => 0), 0]);
    expect(client.getQueryState(search)?.isInvalidated).toBe(true);
  } finally {
    stops.forEach((stop) => stop());
    client.clear();
  }
});

for (const messageId of [undefined, "source-message"]) {
  test(`a library write ${messageId ? "saved from a message refreshes its source page" : "without a source leaves existing record context alone"}`, async () => {
    const client = new QueryClient();
    const library = [...queryKeys.fileLibrary("org"), "list", {}];
    const source = queryKeys.messagePage("org", "conversation", ["source-message"]);
    const unrelated = [
      queryKeys.messagePage("org", "conversation", ["other-message"]),
      queryKeys.related("org", "existing-record"),
      queryKeys.activity("org", "existing-record"),
      queryKeys.recordAttachments("org", "existing-record"),
    ];
    for (const key of [library, source, ...unrelated]) client.setQueryData(key, []);
    try {
      await invalidateFileLibrary(client, "org", { messageId });
      expect(client.getQueryState(library)?.isInvalidated).toBe(true);
      expect(client.getQueryState(source)?.isInvalidated).toBe(!!messageId);
      for (const key of unrelated) expect(client.getQueryState(key)?.isInvalidated).toBe(false);
    } finally {
      client.clear();
    }
  });
}
