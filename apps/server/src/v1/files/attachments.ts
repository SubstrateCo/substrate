import type {
  addRecordAttachments,
  recordAttachmentRequest,
  taskAttachmentTarget,
  messageAttachmentRequest,
} from "@substrate/contracts/files/attachments";
import { isMarkdownFile } from "@substrate/contracts/files/markdown";
import type {
  startTranscription,
  finishTranscription,
} from "@substrate/contracts/files/transcription";

import { committedMutation, type CommittedPublisher } from "../../shared/committed";
import type { WorkspaceScope } from "../../shared/scope/types";
import { ServiceError, serviceResult } from "../../shared/service-result";
import type { ObjectStorage } from "../../storage/types";
import { imagePreview } from "./agent-file-reader";
import type { ImageCodec } from "./images/codec";
import { mediaContent, streamContent, type PlaybackRequest } from "./media-content";
import { textPreview } from "./text-preview";
import type { z } from "zod";

export function createAttachmentService({
  storage,
  images,
  publish,
}: {
  storage: ObjectStorage;
  images: ImageCodec;
  publish: CommittedPublisher;
}) {
  const markdownPreview = (file: { objectKey: string; contentType: string; filename: string }) => {
    if (!isMarkdownFile(file.contentType, file.filename))
      throw new ServiceError("INVALID_INPUT", "This file is not Markdown.");
    return textPreview(storage, file.objectKey);
  };
  const attachmentContent = async (
    file: Parameters<typeof streamContent>[1] & { filename: string },
    request: PlaybackRequest,
  ) => ({
    ...(await streamContent(storage, file, request)),
    filename: file.filename,
  });
  const mutate = committedMutation(publish);
  type Reader<T> = (...args: Parameters<typeof attachmentContent>) => Promise<T>;
  const playback = (file: Parameters<typeof mediaContent>[1], request: PlaybackRequest) =>
    mediaContent(storage, file, request);
  function recordContent<T>(read: Reader<T>) {
    return (
      scope: WorkspaceScope,
      entityId: string,
      input: z.output<typeof recordAttachmentRequest>,
      request: PlaybackRequest,
    ) =>
      serviceResult(async () =>
        read(await scope.repositories.files.content(entityId, input.attachmentId), request),
      );
  }
  function messageContent<T>(read: Reader<T>) {
    return (
      scope: WorkspaceScope,
      input: z.output<typeof messageAttachmentRequest>,
      request: PlaybackRequest,
    ) =>
      serviceResult(async () =>
        read(await scope.repositories.files.messageContent(input), request),
      );
  }
  return {
    startTranscription(scope: WorkspaceScope, input: z.output<typeof startTranscription>) {
      return mutate(() =>
        scope.repositories.transaction((repos) => repos.files.startTranscription(input)),
      );
    },
    finishTranscription(scope: WorkspaceScope, input: z.output<typeof finishTranscription>) {
      return mutate(() =>
        scope.repositories.transaction((repos) => repos.files.finishTranscription(input)),
      );
    },
    recordAttachmentTextPreview(
      scope: WorkspaceScope,
      entityId: string,
      input: z.output<typeof recordAttachmentRequest>,
    ) {
      return serviceResult(async () =>
        markdownPreview(await scope.repositories.files.content(entityId, input.attachmentId)),
      );
    },
    messageAttachmentTextPreview(
      scope: WorkspaceScope,
      input: z.output<typeof messageAttachmentRequest>,
    ) {
      return serviceResult(async () =>
        markdownPreview(await scope.repositories.files.messageContent(input)),
      );
    },
    listRecordAttachments(scope: WorkspaceScope, entityId: string) {
      return serviceResult(() => scope.repositories.files.list(entityId));
    },
    listTaskSourceAttachments(scope: WorkspaceScope, input: z.output<typeof taskAttachmentTarget>) {
      return serviceResult(() => scope.repositories.files.listTaskSource(input));
    },
    attachRecordFiles(
      scope: WorkspaceScope,
      entityId: string,
      input: z.output<typeof addRecordAttachments>,
    ) {
      return serviceResult(async () => {
        await publish(
          await scope.repositories.transaction((repos) =>
            repos.files.add(entityId, input.attachmentFileIds),
          ),
        );
        return { entityId };
      });
    },
    removeRecordAttachment(
      scope: WorkspaceScope,
      entityId: string,
      input: z.output<typeof recordAttachmentRequest>,
    ) {
      return serviceResult(async () => {
        await publish(
          await scope.repositories.transaction((repos) =>
            repos.files.remove(entityId, input.attachmentId),
          ),
        );
        return { attachmentId: input.attachmentId };
      });
    },
    recordAttachmentContent: recordContent(attachmentContent),
    recordAttachmentPlayback: recordContent(playback),
    messageAttachmentPlayback: messageContent(playback),
    messageAttachmentPreview(
      scope: WorkspaceScope,
      input: z.output<typeof messageAttachmentRequest>,
    ) {
      return serviceResult(async () => {
        const file = await scope.repositories.files.messageContent(input);
        const bytes = await imagePreview(storage, images, file.objectKey);
        if (!bytes) throw new ServiceError("INVALID_INPUT", "This file cannot be previewed.");
        return { bytes };
      });
    },
    messageAttachmentContent: messageContent(attachmentContent),
  };
}
export type AttachmentService = ReturnType<typeof createAttachmentService>;
