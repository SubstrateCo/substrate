import type { RecordAttachmentTarget } from "@substrate/contracts/files/attachments";

import { useMutation, useQueryClient } from "@tanstack/react-query";

import { attachRecordFiles, removeRecordAttachment } from "@/api/files/attachments";
import { recordAttachmentsOptions } from "@/queries/files/attachments";

export function useRecordAttachmentMutations(target: RecordAttachmentTarget) {
  const client = useQueryClient();
  const onSuccess = () =>
    client.invalidateQueries({ queryKey: recordAttachmentsOptions(target).queryKey });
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
