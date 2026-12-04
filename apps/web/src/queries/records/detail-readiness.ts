import { useInfiniteQuery, useQuery } from "@tanstack/react-query";

import { relatedRecordsOptions } from "./related";
import { recordAttachmentsOptions } from "@/queries/files/attachments";
import { useFirstPageOnLeave } from "@/queries/pagination/first-page";

export function useRecordSectionsPending(
  organizationId: string,
  entityId: string,
  structure = true,
  enabled = true,
) {
  const structureOptions = relatedRecordsOptions(organizationId, entityId, "structure");
  const linksOptions = relatedRecordsOptions(organizationId, entityId, "links");
  const structureQuery = useInfiniteQuery({
    ...structureOptions,
    enabled: enabled && structure,
    retryOnMount: false,
  });
  const linksQuery = useInfiniteQuery({ ...linksOptions, enabled, retryOnMount: false });
  const attachments = useQuery({
    ...recordAttachmentsOptions({ organizationId, entityId }),
    enabled,
  });
  useFirstPageOnLeave(structureOptions.queryKey);
  useFirstPageOnLeave(linksOptions.queryKey);
  return (
    enabled &&
    ((structure && !structureQuery.isFetched) ||
      !linksQuery.isFetched ||
      !attachments.isFetched ||
      attachments.isPending)
  );
}
