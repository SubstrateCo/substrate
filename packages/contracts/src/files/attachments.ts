import { organizationId, workspaceInput } from "../workspace.ts";
import { mimeType, type MimeType } from "./mime.ts";
import type { Transcription } from "./transcription.ts";
import { z } from "zod";

export const MAX_ATTACHMENTS = 10;
export const attachmentRemovalStatuses = ["removed", "missing_or_removed"] as const;
export type AttachmentRemovalStatus = (typeof attachmentRemovalStatuses)[number];
export const attachmentLocator = z.discriminatedUnion("type", [
  z.object({ type: z.literal("file_record"), recordId: z.uuid() }).strict(),
  z
    .object({ type: z.literal("message_attachment"), messageId: z.uuid(), attachmentId: z.uuid() })
    .strict(),
  z
    .object({ type: z.literal("record_attachment"), recordId: z.uuid(), attachmentId: z.uuid() })
    .strict(),
]);
export const uploadedFileLocator = z
  .object({ type: z.literal("uploaded_file"), fileId: z.uuid() })
  .strict();
export const fileSource = z.union([attachmentLocator, uploadedFileLocator]);
export type FileSource = z.output<typeof fileSource>;
export const attachmentRef = z.object({
  file: attachmentLocator,
  filename: z.string(),
  contentType: mimeType,
  size: z.number().int(),
});
export const attachmentFileIds = z
  .array(z.uuid())
  .max(MAX_ATTACHMENTS)
  .refine((ids) => new Set(ids).size === ids.length, "Select each file only once.");
export interface Attachment {
  id: string;
  fileId: string;
  filename: string;
  size: number;
  contentType: MimeType;
  position: number;
  transcription?: Transcription | null;
}
/** A record that takes attachments, as clients name it. */
export type RecordAttachmentTarget = { organizationId: string; entityId: string };
/** The record in /files/attachments/records/:entityId. */
export const recordAttachmentParam = z.object({ entityId: z.uuid() });
export const addRecordAttachments = workspaceInput.extend({
  attachmentFileIds: attachmentFileIds.min(1),
});
export const recordAttachmentRequest = workspaceInput.extend({
  attachmentId: z.uuid(),
});
/** A task, for the files of the message it was created from. */
export const taskAttachmentTarget = z.object({
  organizationId,
  projectEntityId: z.uuid(),
  taskEntityId: z.uuid(),
});
export const messageAttachmentRequest = z.object({
  organizationId,
  conversationId: z.uuid(),
  messageId: z.uuid(),
  attachmentId: z.uuid(),
});
