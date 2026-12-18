import {
  filePreviewKind,
  libraryRecordTypes,
  type createFolder,
  type saveFile,
  type updateFileRecord,
  type ListLibrary,
} from "@substrate/contracts/files/library";
import { videoContentType } from "@substrate/contracts/files/media";
import type { PermissionLevel } from "@substrate/database";

import type { CommittedPublisher } from "../../shared/committed";
import type { WorkspaceScope } from "../../shared/scope/types";
import { ServiceError, serviceResult } from "../../shared/service-result";
import type { ObjectStorage } from "../../storage/types";
import { storageFileReader } from "./agent-file-reader";
import type { ImageCodec } from "./images/codec";
import { mediaContent, type PlaybackRequest } from "./media-content";
import { textPreview } from "./text-preview";
import type { z } from "zod";

export function createLibraryService(deps: {
  publish: CommittedPublisher;
  storage: ObjectStorage;
  images: ImageCodec;
}) {
  const reader = storageFileReader(deps.storage, deps.images);
  return {
    list: (scope: WorkspaceScope, input: ListLibrary) =>
      serviceResult(() => scope.repositories.library.list(input)),
    get: (scope: WorkspaceScope, recordId: string) =>
      serviceResult(() => scope.repositories.library.get(recordId)),
    access: (scope: WorkspaceScope, recordId: string) =>
      serviceResult(() => scope.repositories.library.access(recordId)),
    share: (
      scope: WorkspaceScope,
      recordId: string,
      actorEntityId: string,
      level: PermissionLevel | null,
    ) =>
      serviceResult(async () => {
        await deps.publish(
          await scope.repositories.transaction((repos) =>
            level
              ? repos.permissions.grant({
                  entityId: recordId,
                  actorEntityId,
                  level,
                  type: libraryRecordTypes,
                })
              : repos.permissions.revoke({
                  entityId: recordId,
                  actorEntityId,
                  type: libraryRecordTypes,
                }),
          ),
        );
        return { shared: true };
      }),
    attach: (scope: WorkspaceScope, recordId: string, fileRecordId: string) =>
      serviceResult(async () =>
        deps.publish(
          await scope.repositories.transaction(async (repos) => {
            const file = await repos.library.content(fileRecordId);
            return repos.files.addResolvedFile(recordId, file.id, true);
          }),
        ),
      ),
    createFolder: (scope: WorkspaceScope, input: z.output<typeof createFolder>) =>
      serviceResult(async () =>
        deps.publish(
          await scope.repositories.transaction((repos) => repos.library.createFolder(input)),
        ),
      ),
    save: (scope: WorkspaceScope, input: z.output<typeof saveFile>) =>
      serviceResult(async () =>
        deps.publish(await scope.repositories.transaction((repos) => repos.library.save(input))),
      ),
    update: (scope: WorkspaceScope, input: z.output<typeof updateFileRecord>) =>
      serviceResult(async () =>
        deps.publish(await scope.repositories.transaction((repos) => repos.library.update(input))),
      ),
    delete: (scope: WorkspaceScope, recordId: string) =>
      serviceResult(async () => {
        await deps.publish(
          await scope.repositories.transaction((repos) => repos.library.delete(recordId)),
        );
        return { deleted: true as const };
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
