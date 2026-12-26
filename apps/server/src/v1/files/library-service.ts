import { filePreviewKind } from "@substrate/contracts/files/library";
import { videoContentType } from "@substrate/contracts/files/media";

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
        const contentType = videoContentType(file.contentType, file.name) ?? file.contentType;
        return mediaContent(deps.storage, { ...file, contentType }, request);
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
