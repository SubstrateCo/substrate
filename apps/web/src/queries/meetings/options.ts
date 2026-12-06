import type { MeetingSnapshot } from "@substrate/contracts/meetings";

import { queryOptions } from "@tanstack/react-query";

import { isAccessFailure } from "@/api/access-failure";
import { getMeeting } from "@/api/meetings/requests";
import { queryKeys } from "@/queries/keys";
import { shareMeetingSnapshot } from "@/queries/meetings/snapshot-order";

export function meetingPollInterval(snapshot: MeetingSnapshot | undefined, participantId?: string) {
  const active =
    participantId &&
    snapshot?.call?.participants.some((participant) => participant.id === participantId);
  return active ? 15_000 : 30_000;
}

export const meetingQueryOptions = (
  organizationId: string,
  conversationId: string,
  activeParticipantId?: string,
  threadId?: string,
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
    refetchInterval: (query) => {
      if (isAccessFailure(query.state.error)) return false;
      return meetingPollInterval(query.state.data, activeParticipantId);
    },
    refetchIntervalInBackground: Boolean(activeParticipantId),
  });
