import type {
  createFolder,
  saveFile,
  updateFileRecord,
  ListLibrary,
} from "@substrate/contracts/files/library";

import { queryOptions, skipToken, useMutation, useQueryClient } from "@tanstack/react-query";

import { queryKeys } from "../keys";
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
    queryFn: recordId ? ({ signal }) => getFileRecord(organizationId, recordId, signal) : skipToken,
    retry: false,
  });
export const filePreviewOptions = (organizationId: string, recordId?: string) =>
  queryOptions({
    queryKey: [...queryKeys.fileLibrary(organizationId), "preview", recordId],
    queryFn: recordId
      ? ({ signal }) => getFilePreview(organizationId, recordId, signal)
      : skipToken,
    retry: false,
  });
export function useFileLibraryMutations(organizationId: string) {
  const client = useQueryClient();
  const refresh = () =>
    client.invalidateQueries({ queryKey: queryKeys.organization(organizationId) });
  return {
    create: useMutation({
      mutationFn: (input: z.output<typeof createFolder>) => createFileFolder(organizationId, input),
      onSuccess: refresh,
    }),
    save: useMutation({
      mutationFn: (input: z.output<typeof saveFile>) => saveLibraryFile(organizationId, input),
      onSuccess: refresh,
    }),
    update: useMutation({
      mutationFn: (input: z.output<typeof updateFileRecord>) =>
        updateLibraryRecord(organizationId, input),
      onSuccess: refresh,
    }),
    remove: useMutation({
      mutationFn: (recordId: string) => deleteLibraryRecord(organizationId, recordId),
      onSuccess: refresh,
    }),
  };
}
