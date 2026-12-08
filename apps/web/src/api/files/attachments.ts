import type {
  RecordAttachmentTarget,
  taskAttachmentTarget,
  messageAttachmentRequest,
} from "@substrate/contracts/files/attachments";
import { readResult } from "@substrate/contracts/http-result";

import { api } from "../client";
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

export type TaskAttachmentTarget = z.input<typeof taskAttachmentTarget>;
export const listTaskSourceAttachments = (data: TaskAttachmentTarget, signal?: AbortSignal) =>
  readResult(api.files.attachments.tasks.source.$get({ query: data }, { init: { signal } }));
export const messageAttachmentUrl = (data: z.input<typeof messageAttachmentRequest>) =>
  api.files.attachments.messages.content.$path({ query: data });
export const messageAttachmentPreviewUrl = (data: z.input<typeof messageAttachmentRequest>) =>
  api.files.attachments.messages.preview.$path({ query: data });

export const getStorageUsage = (organizationId: string, signal?: AbortSignal) =>
  readResult(api.files.storage.$get({ query: { organizationId } }, { init: { signal } }));

export async function uploadAttachment(
  file: File,
  signal: AbortSignal,
  onProgress: (percent: number) => void,
) {
  const ticket = await readResult(
    api.files.uploads.$post(
      {
        json: {
          purpose: "file",
          filename: file.name,
          contentType: file.type || "application/octet-stream",
          size: file.size,
        },
      },
      { init: { signal } },
    ),
  );
  await new Promise<void>((resolve, reject) => {
    const request = new XMLHttpRequest();
    const abort = () => request.abort();
    request.open("PUT", ticket.uploadUrl);
    for (const [key, value] of Object.entries(ticket.headers)) request.setRequestHeader(key, value);
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
    };
    request.onload = () =>
      request.status >= 200 && request.status < 300
        ? resolve()
        : reject(new Error("Upload failed"));
    request.onerror = () => reject(new Error("Upload failed"));
    request.onabort = () => reject(new DOMException("Upload canceled", "AbortError"));
    request.onloadend = () => signal.removeEventListener("abort", abort);
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) {
      signal.removeEventListener("abort", abort);
      reject(signal.reason);
      return;
    }
    request.send(file);
  });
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
