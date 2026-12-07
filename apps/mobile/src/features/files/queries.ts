import type { PermissionLevel } from "@substrate/contracts/access/levels";
import {
  listLibrary,
  type createFolder,
  type saveFile,
  type updateFileRecord,
} from "@substrate/contracts/files/library";

import {
  infiniteQueryOptions,
  queryOptions,
  skipToken,
  useMutation,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";

import { filesApi } from "./api";
import { queryKeys, type QueryScope } from "@/queries/keys";
import type { z } from "zod";

export type FilesView = "all" | "mine" | "shared";
export type FilesKind = "file" | "folder";
export type FilesListInput = {
  folderId?: string;
  view: FilesView;
  query: string;
  kind?: FilesKind;
};

const files = (scope: QueryScope) => queryKeys.domain(scope, "files");
const noCursor = (): string | undefined => undefined;

export const filesQueries = {
  /** One folder's entries, or a search across the library, a page of 50 at a time. */
  list: (scope: QueryScope, { folderId, view, query, kind }: FilesListInput) =>
    infiniteQueryOptions({
      queryKey: [...files(scope), "list", { folderId: folderId ?? null, view, query, kind }],
      queryFn: ({ signal, pageParam }) =>
        filesApi.list(
          scope.organizationId,
          listLibrary.parse({
            // A search looks through every folder, as on the web.
            parentFolderId: query ? undefined : (folderId ?? null),
            view,
            query: query || undefined,
            kind,
            cursor: pageParam,
          }),
          signal,
        ),
      initialPageParam: noCursor(),
      getNextPageParam: (page) => page.nextCursor ?? undefined,
      retry: false,
    }),
  record: (scope: QueryScope, recordId?: string) =>
    queryOptions({
      queryKey: [...files(scope), "record", recordId],
      queryFn: recordId
        ? ({ signal }) => filesApi.record(scope.organizationId, recordId, signal)
        : skipToken,
      retry: false,
    }),
  preview: (scope: QueryScope, recordId?: string) =>
    queryOptions({
      queryKey: [...files(scope), "preview", recordId],
      queryFn: recordId
        ? ({ signal }) => filesApi.preview(scope.organizationId, recordId, signal)
        : skipToken,
      retry: false,
    }),
  access: (scope: QueryScope, recordId: string) =>
    queryOptions({
      queryKey: [...files(scope), "access", recordId],
      queryFn: ({ signal }) => filesApi.access(scope.organizationId, recordId, signal),
      retry: false,
    }),
};

/**
 * Refreshes what a library write changed: the library views, and the record views of the records
 * it touched (the file or folder, and a record it was attached to), which show it in their
 * attachments, links and activity. Previews stay: a file record's content never changes.
 */
export function refreshFiles(client: QueryClient, scope: QueryScope, recordIds: string[] = []) {
  const library = files(scope);
  return Promise.all([
    ...["list", "record", "access"].map((part) =>
      client.invalidateQueries({ queryKey: [...library, part] }),
    ),
    ...recordIds.flatMap((id) => [
      client.invalidateQueries({ queryKey: [...queryKeys.domain(scope, "attachments"), id] }),
      ...["crm", "tasks", "contacts"].map((domain) =>
        client.invalidateQueries({ queryKey: queryKeys.detail(scope, domain, id) }),
      ),
    ]),
  ]);
}

export function useFilesWrite(scope: QueryScope) {
  const client = useQueryClient();
  const { organizationId } = scope;
  return {
    create: useMutation({
      mutationFn: (input: z.output<typeof createFolder>) =>
        filesApi.createFolder(organizationId, input),
      onSuccess: () => refreshFiles(client, scope),
    }),
    save: useMutation({
      mutationFn: (input: z.output<typeof saveFile>) => filesApi.save(organizationId, input),
      onSuccess: () => refreshFiles(client, scope),
    }),
    update: useMutation({
      mutationFn: (input: z.output<typeof updateFileRecord>) =>
        filesApi.update(organizationId, input),
      onSuccess: (_result, input) => refreshFiles(client, scope, [input.recordId]),
    }),
    remove: useMutation({
      mutationFn: (recordId: string) => filesApi.remove(organizationId, recordId),
      onSuccess: (_result, recordId) => refreshFiles(client, scope, [recordId]),
    }),
    share: useMutation({
      mutationFn: ({
        recordId,
        actorEntityId,
        level,
      }: {
        recordId: string;
        actorEntityId: string;
        level: PermissionLevel | null;
      }) => filesApi.share(organizationId, recordId, actorEntityId, level),
      onSuccess: (_result, input) => refreshFiles(client, scope, [input.recordId]),
    }),
    attach: useMutation({
      mutationFn: ({ recordId, fileRecordId }: { recordId: string; fileRecordId: string }) =>
        filesApi.attach(organizationId, recordId, fileRecordId),
      onSuccess: (_result, input) =>
        refreshFiles(client, scope, [input.recordId, input.fileRecordId]),
    }),
  };
}
