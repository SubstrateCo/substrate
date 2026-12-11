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
    structuralSharing: (previous, next) =>
      shareMeetingSnapshot(
        // SAFETY: TanStack passes this query's cached data and its new data, both meeting snapshots.
        previous as MeetingSnapshot | undefined,
        // SAFETY: See above.
        next as MeetingSnapshot,
      ),
    retry: (failures, error) => failures < 1 && !isAccessFailure(error),
    meta: activeParticipantId ? { meetingParticipant: activeParticipantId } : undefined,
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
