import type { PermissionLevel } from "@substrate/contracts/access/levels";
import type {
  createFolder,
  saveFile,
  updateFileRecord,
  ListLibrary,
} from "@substrate/contracts/files/library";
import { readResult } from "@substrate/contracts/http-result";

import { api } from "../client";
import type { z } from "zod";

const library = api["file-library"];
export const listFileRecords = (organizationId: string, input: ListLibrary, signal: AbortSignal) =>
  readResult(
    library.$get(
      {
        query: {
          organizationId,
          ...input,
          labelIds: input.labelIds?.join(","),
          parentFolderId: input.parentFolderId ?? undefined,
          root: input.parentFolderId === null ? "true" : undefined,
          limit: String(input.limit),
        },
      },
      { init: { signal } },
    ),
  );
export const getFileRecord = (organizationId: string, recordId: string, signal: AbortSignal) =>
  readResult(library.record.$get({ query: { organizationId, recordId } }, { init: { signal } }));
export const getFilePreview = (organizationId: string, recordId: string, signal: AbortSignal) =>
  readResult(library.preview.$get({ query: { organizationId, recordId } }, { init: { signal } }));
export const fileDownloadUrl = (organizationId: string, recordId: string) =>
  library.download.$path({ query: { organizationId, recordId } });
export const fileImageUrl = (organizationId: string, recordId: string, version: string) =>
  library.image.$path({ query: { organizationId, recordId, version } });
export const filePlaybackUrl = (organizationId: string, recordId: string) =>
  library.playback.$path({ query: { organizationId, recordId } });
export const createFileFolder = (organizationId: string, input: z.output<typeof createFolder>) =>
  readResult(library.folders.$post({ json: { organizationId, ...input } }));
export const saveLibraryFile = (organizationId: string, input: z.output<typeof saveFile>) =>
  readResult(library.save.$post({ json: { organizationId, ...input } }));
export const updateLibraryRecord = (
  organizationId: string,
  input: z.output<typeof updateFileRecord>,
) => readResult(library.update.$post({ json: { organizationId, ...input } }));
export const deleteLibraryRecord = (organizationId: string, recordId: string) =>
  readResult(library.delete.$post({ json: { organizationId, recordId } }));
export const getFileAccess = (organizationId: string, recordId: string, signal: AbortSignal) =>
  readResult(library.access.$get({ query: { organizationId, recordId } }, { init: { signal } }));
export const shareFileRecord = (
  organizationId: string,
  recordId: string,
  actorEntityId: string,
  level: PermissionLevel | null,
) => readResult(library.share.$post({ json: { organizationId, recordId, actorEntityId, level } }));
export const attachSavedFile = (organizationId: string, recordId: string, fileRecordId: string) =>
  readResult(library.attach.$post({ json: { organizationId, recordId, fileRecordId } }));
