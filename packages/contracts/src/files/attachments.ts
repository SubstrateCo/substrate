import { organizationId } from "../workspace.ts";
import { z } from "zod";

export const MAX_ATTACHMENTS = 10;
export const attachmentFileIds = z
  .array(z.uuid())
  .max(MAX_ATTACHMENTS)
  .refine((ids) => new Set(ids).size === ids.length, "Select each file only once.");
export interface Attachment {
  id: string;
  fileId: string;
  filename: string;
  size: number;
  contentType: string;
  position: number;
}
/** A record that takes attachments, as clients name it. */
export type RecordAttachmentTarget = { organizationId: string; entityId: string };
/** The record in /files/attachments/records/:entityId. */
export const recordAttachmentParam = z.object({ entityId: z.uuid() });
export const recordAttachmentWorkspace = z.object({ organizationId });
export const addRecordAttachments = recordAttachmentWorkspace.extend({
  attachmentFileIds: attachmentFileIds.min(1),
});
export const recordAttachmentRequest = recordAttachmentWorkspace.extend({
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
