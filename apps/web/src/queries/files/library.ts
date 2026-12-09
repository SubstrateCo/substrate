import type {
  createFolder,
  saveFile,
  updateFileRecord,
  ListLibrary,
} from "@substrate/contracts/files/library";

import {
  queryOptions,
  skipToken,
  useMutation,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";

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
    // Not the previews: a file record's content never changes, and a preview reads the stored
    // object again.
    { queryKey: [...library, "list"] },
    { queryKey: [...library, "record"] },
    { queryKey: [...library, "access"] },
    ...ids.flatMap((id) => [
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
  const client = useQueryClient();
  const refresh = (touched?: Parameters<typeof invalidateFileLibrary>[2]) =>
    invalidateFileLibrary(client, organizationId, touched);
  return {
    // A new folder has nothing that names it yet.
    create: useMutation({
      mutationFn: (input: z.output<typeof createFolder>) => createFileFolder(organizationId, input),
      onSuccess: () => refresh(),
    }),
    // A saved file links back to the record or message it came from.
    save: useMutation({
      mutationFn: (input: z.output<typeof saveFile>) => saveLibraryFile(organizationId, input),
      onSuccess: (_result, input) =>
        refresh(
          input.file.type === "message_attachment"
            ? { messageId: input.file.messageId }
            : { recordIds: "recordId" in input.file ? [input.file.recordId] : [] },
        ),
    }),
    update: useMutation({
      mutationFn: (input: z.output<typeof updateFileRecord>) =>
        updateLibraryRecord(organizationId, input),
      onSuccess: (_result, input) => refresh({ recordIds: [input.recordId] }),
    }),
    remove: useMutation({
      mutationFn: (recordId: string) => deleteLibraryRecord(organizationId, recordId),
      onSuccess: (_result, recordId) => refresh({ recordIds: [recordId] }),
    }),
  };
}
