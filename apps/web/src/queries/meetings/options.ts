import type { MeetingSnapshot } from "@substrate/contracts/meetings";

import { queryOptions } from "@tanstack/react-query";

import { isAccessFailure } from "@/api/access-failure";
import { getMeeting } from "@/api/meetings/requests";
import { queryKeys } from "@/queries/keys";
import { shareMeetingSnapshot } from "@/queries/meetings/snapshot-order";
import { realtimeStaleTime } from "@/queries/realtime/stale-time";

/**
 * An admitted participant keeps safety polling for stalled signaling. Otherwise meeting hints
 * refresh the snapshot while realtime is `live`, so it polls only as a fallback.
 */
export function meetingPollInterval(
  snapshot: MeetingSnapshot | undefined,
  participantId?: string,
  live = false,
) {
  const active =
    participantId &&
    snapshot?.call?.participants.some((participant) => participant.id === participantId);
  if (active) return 15_000;
  return live ? false : 30_000;
}

function knownWithoutCall(snapshot: MeetingSnapshot | undefined) {
  return snapshot?.availability === "available" && !snapshot.call;
}

export const meetingQueryOptions = (
  organizationId: string,
  conversationId: string,
  activeParticipantId?: string,
  threadId?: string,
  live = false,
) =>
  queryOptions({
    queryKey: queryKeys.meeting(organizationId, conversationId, threadId),
    queryFn: ({ signal }) =>
      getMeeting({ data: { organizationId, conversationId, threadId }, signal }),
    // A read that started before a newer write must not replace it.
    structuralSharing: (previous, next) =>
      shareMeetingSnapshot(
        // SAFETY: TanStack passes this query's cached data and its new data, both meeting snapshots.
        previous as MeetingSnapshot | undefined,
        // SAFETY: See above.
        next as MeetingSnapshot,
      ),
    // One failed read is not an outage; lost access is final.
    retry: (failures, error) => failures < 1 && !isAccessFailure(error),
    // Hints about the people and media of a call refresh only the session of someone in it.
    meta: activeParticipantId ? { meetingParticipant: activeParticipantId } : undefined,
    // A call that starts sends every viewer of the conversation a hint, so while realtime is live
    // a known "no call" stays true until one arrives: a conversation switch reads nothing.
    staleTime: (query) =>
      live && !activeParticipantId && knownWithoutCall(query.state.data)
        ? Infinity
        : realtimeStaleTime(query),
    refetchInterval: (query) => {
      if (isAccessFailure(query.state.error)) return false;
      return meetingPollInterval(query.state.data, activeParticipantId, live);
    },
    refetchIntervalInBackground: Boolean(activeParticipantId),
  });
