import { useInfiniteQuery, useQuery } from "@tanstack/react-query";

import { useState } from "react";

import { relatedRecordsOptions } from "./related";
import { contactMeetingsOptions } from "@/queries/calendar/options";
import { recordDiscussionOptions, relatedContextOptions } from "@/queries/context/links";
import {
  recordAttachmentsOptions,
  taskSourceAttachmentsOptions,
} from "@/queries/files/attachments";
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
  followUpsPending?: boolean;
  /** The contact whose meetings the panel lists. */
  meetingsOf?: string;
  /** The project whose task source attachments the panel lists. */
  sourceAttachmentsProjectId?: string;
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
    ...discussionPreviewOptions(organizationId, conversationId, discussion.data?.threadId),
    enabled: enabled && !!hiding.discussion && !!conversationId,
  });
  const relatedContext = useQuery({
    ...relatedContextOptions(organizationId, entityId),
    enabled: enabled && !!hiding.relatedContext,
  });
  const meetings = useQuery({
    ...contactMeetingsOptions(organizationId, hiding.meetingsOf ?? ""),
    enabled: enabled && !!hiding.meetingsOf,
  });
  const sourceAttachments = useQuery({
    ...taskSourceAttachmentsOptions({
      organizationId,
      projectEntityId: hiding.sourceAttachmentsProjectId ?? "",
      taskEntityId: entityId,
    }),
    enabled: enabled && !!hiding.sourceAttachmentsProjectId,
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
      !!hiding.followUpsPending ||
      (!!hiding.meetingsOf && !meetings.isFetched) ||
      (!!hiding.sourceAttachmentsProjectId &&
        (!sourceAttachments.isFetched || sourceAttachments.isPending)));
  const [shown, setShown] = useState<string | null>(null);
  if (!pending && enabled && shown !== entityId) setShown(entityId);
  return pending && shown !== entityId;
}
