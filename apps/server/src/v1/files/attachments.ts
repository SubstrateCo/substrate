import type {
  addRecordAttachments,
  recordAttachmentRequest,
  taskAttachmentTarget,
  messageAttachmentRequest,
} from "@substrate/contracts/files/attachments";
import { MAX_FILE_BYTES } from "@substrate/contracts/files/input";

import type { CommittedPublisher } from "../../shared/committed";
import type { WorkspaceScope } from "../../shared/scope/types";
import { ServiceError, serviceResult } from "../../shared/service-result";
import type { ObjectStorage } from "../../storage/types";
import type { ImageCodec } from "./images/codec";
import { previewAttachmentImage } from "./images/policy";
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
  return {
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
    recordAttachmentContent(
      scope: WorkspaceScope,
      entityId: string,
      input: z.output<typeof recordAttachmentRequest>,
    ) {
      return serviceResult(async () => {
        const file = await scope.repositories.files.content(entityId, input.attachmentId);
        return {
          bytes: await storage.read(file.objectKey, MAX_FILE_BYTES),
          filename: file.filename,
        };
      });
    },
    messageAttachmentPreview(
      scope: WorkspaceScope,
      input: z.output<typeof messageAttachmentRequest>,
    ) {
      return serviceResult(async () => {
        const file = await scope.repositories.files.messageContent(input);
        const bytes = await previewAttachmentImage(
          images,
          await storage.read(file.objectKey, MAX_FILE_BYTES),
        );
        if (!bytes) throw new ServiceError("INVALID_INPUT", "This file cannot be previewed.");
        return { bytes };
      });
    },
    messageAttachmentContent(
      scope: WorkspaceScope,
      input: z.output<typeof messageAttachmentRequest>,
    ) {
      return serviceResult(async () => {
        const file = await scope.repositories.files.messageContent(input);
        return {
          bytes: await storage.read(file.objectKey, MAX_FILE_BYTES),
          filename: file.filename,
        };
      });
    },
  };
}
export type AttachmentService = ReturnType<typeof createAttachmentService>;
