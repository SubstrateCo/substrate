import type { PermissionLevel } from "@substrate/contracts/access/levels";
import {
  libraryListQuery,
  type createFolder,
  type ListLibrary,
  type saveFile,
  type updateFileRecord,
} from "@substrate/contracts/files/library";
import { readResult } from "@substrate/contracts/http-result";

import { api } from "@/api/client";
import type { z } from "zod";

const library = api["file-library"];

/** The Files library over the mobile API, the same routes the web reads. */
export const filesApi = {
  list: (organizationId: string, input: ListLibrary, signal?: AbortSignal) =>
    readResult(
      library.$get({ query: libraryListQuery(organizationId, input) }, { init: { signal } }),
    ),
  record: (organizationId: string, recordId: string, signal?: AbortSignal) =>
    readResult(library.record.$get({ query: { organizationId, recordId } }, { init: { signal } })),
  preview: (organizationId: string, recordId: string, signal?: AbortSignal) =>
    readResult(library.preview.$get({ query: { organizationId, recordId } }, { init: { signal } })),
  /** A short-lived signed URL for the file's bytes. */
  content: (organizationId: string, recordId: string, signal?: AbortSignal) =>
    readResult(library.content.$get({ query: { organizationId, recordId } }, { init: { signal } })),
  imageUrl: (organizationId: string, recordId: string) =>
    library.image.$url({ query: { organizationId, recordId } }).toString(),
  access: (organizationId: string, recordId: string, signal?: AbortSignal) =>
    readResult(library.access.$get({ query: { organizationId, recordId } }, { init: { signal } })),
  share: (
    organizationId: string,
    recordId: string,
    actorEntityId: string,
    level: PermissionLevel | null,
  ) =>
    readResult(library.share.$post({ json: { organizationId, recordId, actorEntityId, level } })),
  attach: (organizationId: string, recordId: string, fileRecordId: string) =>
    readResult(library.attach.$post({ json: { organizationId, recordId, fileRecordId } })),
  createFolder: (organizationId: string, input: z.output<typeof createFolder>) =>
    readResult(library.folders.$post({ json: { organizationId, ...input } })),
  save: (organizationId: string, input: z.output<typeof saveFile>) =>
    readResult(library.save.$post({ json: { organizationId, ...input } })),
  update: (organizationId: string, input: z.output<typeof updateFileRecord>) =>
    readResult(library.update.$post({ json: { organizationId, ...input } })),
  remove: (organizationId: string, recordId: string) =>
    readResult(library.delete.$post({ json: { organizationId, recordId } })),
};

export type FileAccess = Awaited<ReturnType<typeof filesApi.access>>;
