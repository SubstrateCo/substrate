import { queryOptions } from "@tanstack/react-query";

import { isAccessFailure } from "@/api/access-failure";
import { meetingRingInbox, listMeetingRings } from "@/api/meetings/rings";
import { queryKeys } from "@/queries/keys";

export const meetingRingInboxOptions = (organizationId: string) =>
  queryOptions({
    queryKey: queryKeys.meetingRingInbox(organizationId),
    queryFn: ({ signal }) => meetingRingInbox({ data: { organizationId }, signal }),
    refetchInterval: (query) => (isAccessFailure(query.state.error) ? false : 30_000),
    refetchIntervalInBackground: true,
    retry: false,
  });
export const meetingRingListOptions = (
  organizationId: string,
  conversationId: string,
  callId: string,
) =>
  queryOptions({
    queryKey: queryKeys.meetingRingList(organizationId, conversationId, callId),
    queryFn: ({ signal }) =>
      listMeetingRings({ data: { organizationId, conversationId, callId }, signal }),
    enabled: !!callId,
    refetchInterval: (query) => {
      if (isAccessFailure(query.state.error)) return false;
      return query.state.data?.rings.some((ring) => ring.state === "pending") ? 10_000 : 60_000;
    },
    refetchIntervalInBackground: true,
    retry: false,
  });
