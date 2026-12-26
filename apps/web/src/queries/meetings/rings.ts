import { readResult } from "@substrate/contracts/http-result";
import type { MeetingRing } from "@substrate/contracts/meetings";

import { queryOptions } from "@tanstack/react-query";

import { isAccessFailure } from "@/api/access-failure";
import { api } from "@/api/client";
import { queryKeys } from "@/queries/keys";

/** Pending rings that have not expired by `now`. */
export function pendingMeetingRings(rings: readonly MeetingRing[], now: number) {
  return rings.filter((ring) => ring.state === "pending" && Date.parse(ring.expiresAt) > now);
}

export type MeetingCallOutcome = "calling" | "declined" | "no-answer" | "answered";

/**
 * What the caller's latest ring to each person shows at `now`. A pending ring past its expiry
 * had no answer, even before the server marks it expired. A cancelled ring shows nothing.
 */
export function meetingCallOutcomes(rings: readonly MeetingRing[], now: number) {
  const latest = new Map<string, MeetingRing>();
  for (const ring of rings) {
    const previous = latest.get(ring.targetActorId);
    if (!previous || Date.parse(ring.createdAt) > Date.parse(previous.createdAt))
      latest.set(ring.targetActorId, ring);
  }
  const outcomes = new Map<string, MeetingCallOutcome>();
  for (const [actorId, ring] of latest) {
    if (ring.state === "pending")
      outcomes.set(actorId, Date.parse(ring.expiresAt) > now ? "calling" : "no-answer");
    else if (ring.state === "expired") outcomes.set(actorId, "no-answer");
    else if (ring.state === "declined") outcomes.set(actorId, "declined");
    else if (ring.state === "accepted") outcomes.set(actorId, "answered");
  }
  return outcomes;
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
      ringsOnClientClock(
        await readResult(
          api.meetings.rings.inbox.$get({ query: { organizationId } }, { init: { signal } }),
        ),
      ),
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
        await readResult(
          api.meetings.rings.list.$get(
            { query: { organizationId, conversationId, callId } },
            { init: { signal } },
          ),
        ),
      ),
    enabled: !!callId,
    refetchInterval: (query) => {
      if (live || isAccessFailure(query.state.error)) return false;
      return query.state.data?.rings.some((ring) => ring.state === "pending") ? 10_000 : 60_000;
    },
    refetchIntervalInBackground: true,
    retry: false,
  });
