import type { ContactTimelineMode } from "@substrate/contracts/contacts/records";

import { queryOptions } from "@tanstack/react-query";

import { cachedQuery, startsInAnyOrganization } from "../cached-data";
import { queryKeys } from "../keys";
import { getFollowUps, getContactTimeline } from "@/api/contacts/requests";

export const followUpsOptions = (organizationId: string, entityId: string) =>
  queryOptions({
    queryKey: [...queryKeys.contactRecords(organizationId), "follow-ups", entityId],
    meta: { refreshError: "Couldn’t refresh follow-ups" },
    queryFn: ({ signal }) => getFollowUps({ data: { organizationId, entityId }, signal }),
    retry: false,
  });
export const followUpsCache = cachedQuery<typeof followUpsOptions>({
  owns: (queryKey) =>
    startsInAnyOrganization(queryKey, [...queryKeys.contactRecords(""), "follow-ups"]),
});
export const contactTimelineOptions = (
  organizationId: string,
  entityId: string,
  mode: ContactTimelineMode,
  before: { beforeOccurredAt: string; beforeEntityId: string } | null,
) =>
  queryOptions({
    queryKey: [...queryKeys.contactRecords(organizationId), "timeline", entityId, mode, before],
    meta: { refreshError: "Couldn’t refresh the timeline" },
    queryFn: ({ signal }) =>
      getContactTimeline({ data: { organizationId, entityId, mode, ...before }, signal }),
    retry: false,
  });
