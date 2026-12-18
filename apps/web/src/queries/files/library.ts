import type {
  createFolder,
  LibraryRecord,
  saveFile,
  updateFileRecord,
  ListLibrary,
} from "@substrate/contracts/files/library";

import { queryOptions, skipToken, type QueryClient } from "@tanstack/react-query";

import { useInvalidatingMutation } from "../invalidation";
import { queryKeys } from "../keys";
import { invalidateTargets, searchTargets } from "../targets";
import { getStorageUsage } from "@/api/files/attachments";
import {
  createFileFolder,
  deleteLibraryRecord,
  getFilePreview,
  getFileRecord,
  listFileRecords,
  saveLibraryFile,
  updateLibraryRecord,
} from "@/api/files/library";
import type { z } from "zod";

export const fileLibraryOptions = (organizationId: string, input: ListLibrary) =>
  queryOptions({
    queryKey: [...queryKeys.fileLibrary(organizationId), "list", input],
    queryFn: ({ signal }) => listFileRecords(organizationId, input, signal),
  });
export const fileRecordOptions = (organizationId: string, recordId?: string) =>
  queryOptions({
    queryKey: [...queryKeys.fileLibrary(organizationId), "record", recordId],
    meta: { refreshError: "Couldn’t refresh file" },
    queryFn: recordId ? ({ signal }) => getFileRecord(organizationId, recordId, signal) : skipToken,
    retry: false,
  });

/** Finds a file or folder already loaded in any cached library list page for instant detail/folder paint. */
export function cachedLibraryRecord(
  client: QueryClient,
  organizationId: string,
  recordId?: string,
): LibraryRecord | undefined {
  if (!recordId) return undefined;
  const pages = client.getQueriesData<{ items: LibraryRecord[] }>({
    queryKey: [...queryKeys.fileLibrary(organizationId), "list"],
  });
  for (const [, page] of pages) {
    const match = page?.items.find((item) => item.entityId === recordId);
    if (match) return match;
  }
  return undefined;
}
export const filePreviewOptions = (organizationId: string, recordId?: string) =>
  queryOptions({
    queryKey: [...queryKeys.fileLibrary(organizationId), "preview", recordId],
    meta: { refreshError: "Couldn’t refresh the preview" },
    queryFn: recordId
      ? ({ signal }) => getFilePreview(organizationId, recordId, signal)
      : skipToken,
    retry: false,
  });

/** The workspace's stored bytes and pooled quota. The uploader's own uploads refresh it. */
export const fileStorageOptions = (organizationId: string) =>
  queryOptions({
    queryKey: queryKeys.fileStorage(organizationId),
    queryFn: ({ signal }) => getStorageUsage(organizationId, signal),
  });

/**
 * Refreshes what a library write changed: the library views, and the views of the records it
 * touched (the file or folder itself, and a record it was attached to or saved from), or of the
 * message it was saved from. Other records' views in the workspace did not change.
 */
export function invalidateFileLibrary(
  client: QueryClient,
  organizationId: string,
  touched: { recordIds?: string[]; messageId?: string } = {},
) {
  const library = queryKeys.fileLibrary(organizationId);
  const ids = touched.recordIds ?? [];
  return invalidateTargets(client, [
    { queryKey: [...library, "list"] },
    { queryKey: [...library, "record"] },
    { queryKey: [...library, "access"] },
    ...ids.flatMap((id) => [
      { queryKey: [...library, "preview", id] },
      { queryKey: queryKeys.recordAttachments(organizationId, id) },
      { queryKey: queryKeys.related(organizationId, id) },
      { queryKey: queryKeys.activity(organizationId, id) },
    ]),
    ...(ids.length
      ? [
          { queryKey: queryKeys.messagePages(organizationId), linksTo: ids },
          { queryKey: queryKeys.recordLabels(organizationId), linksTo: ids },
        ]
      : []),
    ...(touched.messageId
      ? [{ queryKey: queryKeys.messagePages(organizationId), withMessage: touched.messageId }]
      : []),
    ...searchTargets(organizationId),
  ]);
}

export function useFileLibraryMutations(organizationId: string) {
  return {
    create: useInvalidatingMutation(
      (input: z.output<typeof createFolder>) => createFileFolder(organizationId, input),
      (client) => invalidateFileLibrary(client, organizationId),
    ),
    save: useInvalidatingMutation(
      (input: z.output<typeof saveFile>) => saveLibraryFile(organizationId, input),
      (client, result, input) =>
        invalidateFileLibrary(
          client,
          organizationId,
          input.file.type === "message_attachment"
            ? { recordIds: [result.entityId], messageId: input.file.messageId }
            : {
                recordIds: [
                  result.entityId,
                  ...("recordId" in input.file ? [input.file.recordId] : []),
                ],
              },
        ),
    ),
    update: useInvalidatingMutation(
      (input: z.output<typeof updateFileRecord>) => updateLibraryRecord(organizationId, input),
      (client, _result, input) =>
        invalidateFileLibrary(client, organizationId, { recordIds: [input.recordId] }),
    ),
    remove: useInvalidatingMutation(
      (recordId: string) => deleteLibraryRecord(organizationId, recordId),
      (client, _result, recordId) =>
        invalidateFileLibrary(client, organizationId, { recordIds: [recordId] }),
    ),
  };
}
