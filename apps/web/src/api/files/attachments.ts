import type {
  RecordAttachmentTarget,
  taskAttachmentTarget,
  messageAttachmentRequest,
} from "@substrate/contracts/files/attachments";
import { readResult } from "@substrate/contracts/http-result";

import { api } from "../client";
import { Effect, Schedule } from "effect";
import type { z } from "zod";
const recordAttachments = api.files.attachments.records[":entityId"];
export const listRecordAttachments = (
  { organizationId, entityId }: RecordAttachmentTarget,
  signal?: AbortSignal,
) =>
  readResult(
    recordAttachments.$get(
      { param: { entityId }, query: { organizationId } },
      { init: { signal } },
    ),
  );
export const attachRecordFiles = (
  { organizationId, entityId }: RecordAttachmentTarget,
  attachmentFileIds: string[],
) =>
  readResult(
    recordAttachments.$post({ param: { entityId }, json: { organizationId, attachmentFileIds } }),
  );
export const removeRecordAttachment = (
  { organizationId, entityId }: RecordAttachmentTarget,
  attachmentId: string,
) =>
  readResult(
    recordAttachments.$delete({ param: { entityId }, json: { organizationId, attachmentId } }),
  );
export const recordAttachmentUrl = (
  { organizationId, entityId }: RecordAttachmentTarget,
  attachmentId: string,
) =>
  recordAttachments.content.$path({
    param: { entityId },
    query: { organizationId, attachmentId },
  });
export const recordAttachmentPlaybackUrl = (
  { organizationId, entityId }: RecordAttachmentTarget,
  attachmentId: string,
) =>
  recordAttachments.playback.$path({
    param: { entityId },
    query: { organizationId, attachmentId },
  });

export type TaskAttachmentTarget = z.input<typeof taskAttachmentTarget>;
export const listTaskSourceAttachments = (data: TaskAttachmentTarget, signal?: AbortSignal) =>
  readResult(api.files.attachments.tasks.source.$get({ query: data }, { init: { signal } }));
export const messageAttachmentUrl = (data: z.input<typeof messageAttachmentRequest>) =>
  api.files.attachments.messages.content.$path({ query: data });
export const messageAttachmentPlaybackUrl = (data: z.input<typeof messageAttachmentRequest>) =>
  api.files.attachments.messages.playback.$path({ query: data });
export const messageAttachmentPreviewUrl = (data: z.input<typeof messageAttachmentRequest>) =>
  api.files.attachments.messages.preview.$path({ query: data });
export const getMessageAttachmentTextPreview = (
  data: z.input<typeof messageAttachmentRequest>,
  signal?: AbortSignal,
) =>
  readResult(
    api.files.attachments.messages["text-preview"].$get({ query: data }, { init: { signal } }),
  );
export const getRecordAttachmentTextPreview = (
  { organizationId, entityId }: RecordAttachmentTarget,
  attachmentId: string,
  signal?: AbortSignal,
) =>
  readResult(
    recordAttachments["text-preview"].$get(
      { param: { entityId }, query: { organizationId, attachmentId } },
      { init: { signal } },
    ),
  );

export const getStorageUsage = (organizationId: string, signal?: AbortSignal) =>
  readResult(api.files.storage.$get({ query: { organizationId } }, { init: { signal } }));

class TransferError extends Error {
  constructor(readonly retryable: boolean) {
    super("Upload failed");
  }
}

// Only repeat the PUT to the same temporary object. Never create a second ticket on retry.
export function putAttachment(
  ticket: { uploadUrl: string; headers: Record<string, string> },
  file: File,
  onProgress: (percent: number) => void,
) {
  return Effect.callback<void, TransferError>((resume) => {
    const request = new XMLHttpRequest();
    request.open("PUT", ticket.uploadUrl);
    for (const [key, value] of Object.entries(ticket.headers)) request.setRequestHeader(key, value);
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
    };
    request.onload = () => {
      const { status } = request;
      if (status >= 200 && status < 300) resume(Effect.void);
      else resume(Effect.fail(new TransferError(status === 408 || status >= 500)));
    };
    request.onerror = () => resume(Effect.fail(new TransferError(true)));
    request.onabort = () => resume(Effect.fail(new TransferError(false)));
    request.send(file);
    return Effect.sync(() => request.abort());
  }).pipe(
    Effect.retry({
      times: 1,
      schedule: Schedule.spaced("1 second"),
      while: (error) => error.retryable,
    }),
  );
}

export async function uploadAttachment(
  file: File,
  signal: AbortSignal,
  onProgress: (percent: number) => void,
  expectedScope?: { userId: string; organizationId: string },
) {
  const ticket = await readResult(
    api.files.uploads.$post(
      {
        json: {
          purpose: "file",
          expectedScope,
          filename: file.name,
          contentType: file.type.split(";")[0]?.trim() || "application/octet-stream",
          size: file.size,
        },
      },
      { init: { signal } },
    ),
  );
  signal.throwIfAborted();
  await Effect.runPromise(putAttachment(ticket, file, onProgress), { signal });
  signal.throwIfAborted();
  const completed = await readResult(
    api.files.uploads[":id"].complete.$post(
      { param: { id: ticket.uploadId } },
      { init: { signal } },
    ),
  );
  signal.throwIfAborted();
  return completed.fileId;
}
