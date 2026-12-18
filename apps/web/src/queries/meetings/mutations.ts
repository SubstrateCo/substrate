import type {
  MeetingDurationMinutes,
  MeetingExtraMinutes,
  MeetingSnapshot,
} from "@substrate/contracts/meetings";

import {
  mutationOptions,
  useMutation,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";

import {
  endMeeting,
  extendMeeting,
  joinMeeting,
  leaveMeeting,
  removeMeetingParticipant,
} from "@/api/meetings/requests";
import { queryKeys } from "@/queries/keys";
import { writeMeetingSnapshot } from "@/queries/meetings/snapshot-order";
import { invalidateTargets } from "@/queries/targets";

export function meetingMutationOptions(
  client: QueryClient,
  organizationId: string,
  conversationId: string,
  threadId?: string,
  callId?: string,
  durationMinutes?: MeetingDurationMinutes,
) {
  const target = { organizationId, conversationId, threadId };
  const queryKey = queryKeys.meeting(organizationId, conversationId, threadId);
  const captureSnapshot = () => {
    const query = client.getQueryCache().find({ queryKey, exact: true });
    return { query, dataUpdateCount: query?.state.dataUpdateCount };
  };
  const updateSnapshot = (
    snapshot: MeetingSnapshot,
    _variables: string | { callId: string; participantId: string },
    previous: ReturnType<typeof captureSnapshot>,
  ) => {
    const current = captureSnapshot();
    const ringsKey = queryKeys.meetingRingList(organizationId, conversationId);
    if (
      current.query !== previous.query ||
      current.dataUpdateCount !== previous.dataUpdateCount ||
      client.isFetching({ queryKey, exact: true })
    ) {
      return invalidateTargets(client, [{ queryKey }, { queryKey: ringsKey }]);
    }
    writeMeetingSnapshot(client, queryKey, snapshot);
    return invalidateTargets(client, [{ queryKey: ringsKey }]);
  };
  const snapshotMutation = <TVariables extends string | { callId: string; participantId: string }>(
    mutationFn: (variables: TVariables) => Promise<MeetingSnapshot>,
  ) =>
    mutationOptions({
      mutationFn,
      onMutate: captureSnapshot,
      onSuccess: updateSnapshot,
    });
  return {
    join: mutationOptions({
      mutationFn: () => joinMeeting({ data: { ...target, callId, durationMinutes } }),
      onSuccess: (result) => writeMeetingSnapshot(client, queryKey, result.snapshot),
    }),
    leave: snapshotMutation((data: { callId: string; participantId: string }) =>
      leaveMeeting({ data: { ...target, ...data } }),
    ),
    end: snapshotMutation((callId: string) => endMeeting({ data: { ...target, callId } })),
    remove: snapshotMutation((data: { callId: string; participantId: string }) =>
      removeMeetingParticipant({ data: { ...target, ...data } }),
    ),
    extend: mutationOptions({
      mutationFn: (data: { callId: string; participantId: string; minutes: MeetingExtraMinutes }) =>
        extendMeeting({ data: { ...target, ...data } }),
      onSuccess: (snapshot) => writeMeetingSnapshot(client, queryKey, snapshot),
    }),
  };
}

export function useMeetingActions(
  organizationId: string,
  conversationId: string,
  threadId?: string,
  callId?: string,
  durationMinutes?: MeetingDurationMinutes,
) {
  const options = meetingMutationOptions(
    useQueryClient(),
    organizationId,
    conversationId,
    threadId,
    callId,
    durationMinutes,
  );
  return {
    join: useMutation(options.join),
    leave: useMutation(options.leave),
    end: useMutation(options.end),
    remove: useMutation(options.remove),
    extend: useMutation(options.extend),
  };
}
