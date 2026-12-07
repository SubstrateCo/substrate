import { ringsOnClientClock } from "@substrate/contracts/meetings/ring-clock";

import { queryOptions } from "@tanstack/react-query";

import { isAccessFailure } from "@/api/access-failure";
import { meetingRingInbox, listMeetingRings } from "@/api/meetings/rings";
import { queryKeys } from "@/queries/keys";

/** While realtime is `live`, ring hints refresh the inbox, so it polls only as a fallback. */
export const meetingRingInboxOptions = (organizationId: string, live = false) =>
  queryOptions({
    queryKey: queryKeys.meetingRingInbox(organizationId),
    queryFn: async ({ signal }) =>
      ringsOnClientClock(await meetingRingInbox({ data: { organizationId }, signal })),
    refetchInterval: (query) => (live || isAccessFailure(query.state.error) ? false : 30_000),
    refetchIntervalInBackground: true,
    retry: false,
  });
/** Ring hints reach the caller too, so the list also polls only while realtime is not `live`. */
export const meetingRingListOptions = (
  organizationId: string,
  conversationId: string,
  callId: string,
  live = false,
) =>
  queryOptions({
    queryKey: queryKeys.meetingRingList(organizationId, conversationId, callId),
    queryFn: async ({ signal }) =>
      ringsOnClientClock(
        await listMeetingRings({ data: { organizationId, conversationId, callId }, signal }),
      ),
    enabled: !!callId,
    refetchInterval: (query) => {
      if (live || isAccessFailure(query.state.error)) return false;
      return query.state.data?.rings.some((ring) => ring.state === "pending") ? 10_000 : 60_000;
    },
    refetchIntervalInBackground: true,
    retry: false,
  });
