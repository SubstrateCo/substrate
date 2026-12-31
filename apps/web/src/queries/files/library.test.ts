import type { LibraryRecord } from "@substrate/contracts/files/library";

import { QueryClient, QueryObserver, type QueryKey } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { cachedLibraryRecord, invalidateFileLibrary } from "./library";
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
    queryKeys.fileStorage("org"),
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

test("a library write refreshes labels for both the saved file and its source, not unrelated batches", async () => {
  const client = new QueryClient();
  const labels = (id: string) => queryKeys.recordLabels("org", [id]);
  for (const id of ["file", "source", "other"]) client.setQueryData(labels(id), [{ id }]);
  try {
    await invalidateFileLibrary(client, "org", { recordIds: ["file", "source"] });
    expect(client.getQueryState(labels("file"))?.isInvalidated).toBe(true);
    expect(client.getQueryState(labels("source"))?.isInvalidated).toBe(true);
    expect(client.getQueryState(labels("other"))?.isInvalidated).toBe(false);
  } finally {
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

test("cachedLibraryRecord seeds detail and folder views from cached library list pages", () => {
  const client = new QueryClient();
  const item: LibraryRecord = {
    entityId: "file-1",
    entityType: "file",
    name: "Spec.png",
    parentFolderId: null,
    accessEntityId: "file-1",
    level: "view",
    archived: false,
    contentType: "image/png",
    size: 1024,
    file: { type: "file_record", recordId: "file-1" },
    createdAt: "2026-12-10T09:00:00.000Z",
    updatedAt: "2026-12-10T09:00:00.000Z",
  };
  client.setQueryData([...queryKeys.fileLibrary("org"), "list", { view: "all" }], {
    items: [item],
  });
  try {
    expect(cachedLibraryRecord(client, "org", "file-1")).toEqual(item);
    expect(cachedLibraryRecord(client, "org", "missing")).toBeUndefined();
    expect(cachedLibraryRecord(client, "other", "file-1")).toBeUndefined();
  } finally {
    client.clear();
  }
});
