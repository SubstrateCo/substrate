import type { RecordAttachmentTarget } from "@substrate/contracts/files/attachments";

import { queryOptions } from "@tanstack/react-query";

import {
  listRecordAttachments,
  listTaskSourceAttachments,
  type TaskAttachmentTarget,
} from "@/api/files/attachments";
import { queryKeys } from "@/queries/keys";

export const recordAttachmentsOptions = ({ organizationId, entityId }: RecordAttachmentTarget) =>
  queryOptions({
    queryKey: queryKeys.recordAttachments(organizationId, entityId),
    meta: { refreshError: "Couldn’t refresh attachments" },
    queryFn: ({ signal }) => listRecordAttachments({ organizationId, entityId }, signal),
  });

export const taskSourceAttachmentsOptions = ({
  organizationId,
  projectEntityId,
  taskEntityId,
}: TaskAttachmentTarget) =>
  queryOptions({
    queryKey: queryKeys.taskSourceAttachments(organizationId, projectEntityId, taskEntityId),
    queryFn: ({ signal }) =>
      listTaskSourceAttachments({ organizationId, projectEntityId, taskEntityId }, signal),
  });
