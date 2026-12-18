import type { RecordAttachmentTarget } from "@substrate/contracts/files/attachments";

import type { QueryClient } from "@tanstack/react-query";

import { attachRecordFiles, removeRecordAttachment } from "@/api/files/attachments";
import { recordAttachmentsOptions } from "@/queries/files/attachments";
import { useInvalidatingMutation } from "@/queries/invalidation";
import { invalidateTargets } from "@/queries/targets";

export function useRecordAttachmentMutations(target: RecordAttachmentTarget) {
  const invalidate = (client: QueryClient) => invalidateRecordAttachments(client, target);
  return {
    add: useInvalidatingMutation(
      (attachmentFileIds: string[]) => attachRecordFiles(target, attachmentFileIds),
      invalidate,
    ),
    remove: useInvalidatingMutation(
      (attachmentId: string) => removeRecordAttachment(target, attachmentId),
      invalidate,
    ),
  };
}

export function invalidateRecordAttachments(client: QueryClient, target: RecordAttachmentTarget) {
  return invalidateTargets(client, [{ queryKey: recordAttachmentsOptions(target).queryKey }]);
}
