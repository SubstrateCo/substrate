import type { MeetingRing } from "@substrate/contracts/meeting-rings";

import { queryOptions } from "@tanstack/react-query";

import { isAccessFailure } from "@/api/access-failure";
import { meetingRingInbox, listMeetingRings } from "@/api/meetings/rings";
import { queryKeys } from "@/queries/keys";

/** Pending rings that have not expired by `now`. */
export function pendingMeetingRings(rings: readonly MeetingRing[], now: number) {
  return rings.filter((ring) => ring.state === "pending" && Date.parse(ring.expiresAt) > now);
}

/**
 * Moves each ring's `expiresAt` to the client clock: the ring keeps the lifetime it had at the
 * server's `serverNow`, counted from `receivedAt`. A client clock ahead of the server would
 * otherwise hide a 30 s ring at once.
 */
export function ringsOnClientClock<T extends { rings: MeetingRing[]; serverNow: string }>(
  response: T,
  receivedAt = Date.now(),
): T {
  const skew = receivedAt - Date.parse(response.serverNow);
  return {
    ...response,
    rings: response.rings.map((ring) => ({
      ...ring,
      expiresAt: new Date(Date.parse(ring.expiresAt) + skew).toISOString(),
    })),
  };
}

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
