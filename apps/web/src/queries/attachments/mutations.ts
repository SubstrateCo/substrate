import type { RecordAttachmentTarget } from "@substrate/contracts/files/attachments";

import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";

import { attachRecordFiles, removeRecordAttachment } from "@/api/files/attachments";
import { recordAttachmentsOptions } from "@/queries/files/attachments";
import { invalidateTargets } from "@/queries/targets";

export function useRecordAttachmentMutations(target: RecordAttachmentTarget) {
  const client = useQueryClient();
  const onSuccess = () => invalidateRecordAttachments(client, target);
  const add = useMutation({
    mutationFn: (attachmentFileIds: string[]) => attachRecordFiles(target, attachmentFileIds),
    onSuccess,
  });
  const remove = useMutation({
    mutationFn: (attachmentId: string) => removeRecordAttachment(target, attachmentId),
    onSuccess,
  });
  return { add, remove };
}

export function invalidateRecordAttachments(client: QueryClient, target: RecordAttachmentTarget) {
  return invalidateTargets(client, [{ queryKey: recordAttachmentsOptions(target).queryKey }]);
}
