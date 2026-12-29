import { filePreviewKind } from "@substrate/contracts/files/library";

import type { WorkspaceScope } from "../../shared/scope/types";
import { ServiceError, serviceResult } from "../../shared/service-result";
import type { ObjectStorage } from "../../storage/types";
import { storageFileReader } from "./agent-file-reader";
import type { ImageCodec } from "./images/codec";
import { mediaContent, type PlaybackRequest } from "./media-content";
import { textPreview } from "./text-preview";

export function createLibraryService(deps: { storage: ObjectStorage; images: ImageCodec }) {
  const reader = storageFileReader(deps.storage, deps.images);
  return {
    attachToRecord: (scope: WorkspaceScope, recordId: string, fileRecordId: string) =>
      scope.repositories.transaction(async (repos) => {
        const file = await repos.library.content(fileRecordId);
        return repos.files.addResolvedFile(recordId, file.id, true);
      }),
    content: (scope: WorkspaceScope, recordId: string) =>
      serviceResult(async () => {
        const file = await scope.repositories.library.content(recordId);
        return {
          url: await deps.storage.signDownload(file.objectKey, {
            kind: "attachment",
            filename: file.name,
          }),
        };
      }),
    playback: (scope: WorkspaceScope, recordId: string, request: PlaybackRequest) =>
      serviceResult(async () => {
        const file = await scope.repositories.library.content(recordId);
        return mediaContent(deps.storage, { ...file, filename: file.name }, request);
      }),
    preview: (scope: WorkspaceScope, recordId: string) =>
      serviceResult(async () => {
        const file = await scope.repositories.library.content(recordId);
        const kind = filePreviewKind(file.contentType, file.name);
        if (kind === "text") return textPreview(deps.storage, file.objectKey);
        return { text: null, truncated: false, image: kind === "image" };
      }),
    image: (scope: WorkspaceScope, recordId: string) =>
      serviceResult(async () => {
        const file = await scope.repositories.library.content(recordId);
        if (filePreviewKind(file.contentType, file.name) !== "image")
          throw new ServiceError("NOT_FOUND", "Image preview unavailable.");
        const bytes = await reader.preview(file.objectKey);
        if (!bytes) throw new ServiceError("NOT_FOUND", "Image preview unavailable.");
        return { bytes };
      }),
  };
}
export type LibraryService = ReturnType<typeof createLibraryService>;
