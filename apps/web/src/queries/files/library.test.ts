import { QueryClient, QueryObserver, type QueryKey } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { invalidateFileLibrary } from "./library";
import { expect, test } from "bun:test";

test("a library write refreshes the library and the records it touched, not the workspace", async () => {
  const client = new QueryClient();
  const affected: QueryKey[] = [
    [...queryKeys.fileLibrary("org"), "list", {}],
    [...queryKeys.fileLibrary("org"), "record", "file"],
    [...queryKeys.fileLibrary("org"), "access", "folder"],
    // The renamed file's own views, and the task it is attached to.
    queryKeys.related("org", "file"),
    queryKeys.activity("org", "file"),
    queryKeys.recordAttachments("org", "task"),
  ];
  const quiet: QueryKey[] = [
    // Previews never change; other records' views do not show this file.
    [...queryKeys.fileLibrary("org"), "preview", "file"],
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
    // Before: every record's attachments, related and activity views were read again.
    expect(reads).toEqual([...affected.map(() => 1), ...quiet.map(() => 0), 0]);
    expect(client.getQueryState(search)?.isInvalidated).toBe(true);
  } finally {
    stops.forEach((stop) => stop());
    client.clear();
  }
});
