import type { MeetingSnapshot } from "@substrate/contracts/meetings";

import { queryOptions } from "@tanstack/react-query";

import { isAccessFailure } from "@/api/access-failure";
import { getMeeting } from "@/api/meetings/requests";
import { queryKeys } from "@/queries/keys";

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
    retry: false,
    refetchInterval: (query) => {
      if (isAccessFailure(query.state.error)) return false;
      return meetingPollInterval(query.state.data, activeParticipantId);
    },
    refetchIntervalInBackground: Boolean(activeParticipantId),
  });
