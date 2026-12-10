import { useInfiniteQuery, useQuery } from "@tanstack/react-query";

import { useState } from "react";

import { relatedRecordsOptions } from "./related";
import { contactMeetingsOptions } from "@/queries/calendar/options";
import { recordDiscussionOptions, relatedContextOptions } from "@/queries/context/links";
import { followUpsOptions } from "@/queries/crm/options";
import { recordAttachmentsOptions } from "@/queries/files/attachments";
import { discussionPreviewOptions } from "@/queries/messaging/options";
import { useFirstPageOnLeave } from "@/queries/pagination/first-page";

/**
 * Sections a record panel leaves out while they are empty. The panel waits for them, so a
 * section that turns out empty never appears and then vanishes. The sections read the same
 * queries, so waiting adds no requests.
 */
type HidingSections = {
  discussion?: boolean;
  relatedContext?: boolean;
  followUps?: boolean;
  /** The contact whose meetings the panel lists. */
  meetingsOf?: string;
};

export function useRecordSectionsPending(
  organizationId: string,
  entityId: string,
  structure = true,
  enabled = true,
  hiding: HidingSections = {},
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
  const discussion = useQuery({
    ...recordDiscussionOptions(organizationId, entityId),
    enabled: enabled && !!hiding.discussion,
  });
  const conversationId = discussion.data?.conversationId ?? null;
  const messages = useQuery({
    ...discussionPreviewOptions(organizationId, conversationId),
    enabled: enabled && !!hiding.discussion && !!conversationId,
  });
  const relatedContext = useQuery({
    ...relatedContextOptions(organizationId, entityId),
    enabled: enabled && !!hiding.relatedContext,
  });
  const followUps = useQuery({
    ...followUpsOptions(organizationId, entityId),
    enabled: enabled && !!hiding.followUps,
  });
  const meetings = useQuery({
    ...contactMeetingsOptions(organizationId, hiding.meetingsOf ?? ""),
    enabled: enabled && !!hiding.meetingsOf,
  });
  useFirstPageOnLeave(structureOptions.queryKey);
  useFirstPageOnLeave(linksOptions.queryKey);
  const pending =
    enabled &&
    ((structure && !structureQuery.isFetched) ||
      !linksQuery.isFetched ||
      !attachments.isFetched ||
      attachments.isPending ||
      (!!hiding.discussion &&
        (!discussion.isFetched || (!!conversationId && !messages.isFetched))) ||
      (!!hiding.relatedContext && !relatedContext.isFetched) ||
      (!!hiding.followUps && !followUps.isFetched) ||
      (!!hiding.meetingsOf && !meetings.isFetched));
  // Wait only for the first load. A read that starts later, such as the messages of a discussion
  // the person just started, must not unmount the open record and the work in it.
  const [shown, setShown] = useState<string | null>(null);
  if (!pending && enabled && shown !== entityId) setShown(entityId);
  return pending && shown !== entityId;
}
