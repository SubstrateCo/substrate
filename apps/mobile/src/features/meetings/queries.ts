import type { MeetingSnapshot } from "@substrate/contracts/meetings";
import {
  knownWithoutCall,
  meetingPollInterval,
  supersedesMeetingSnapshot,
} from "@substrate/contracts/meetings/snapshot-order";

import {
  queryOptions,
  replaceEqualDeep,
  useMutation,
  useQueryClient,
  type QueryClient,
  type QueryKey,
} from "@tanstack/react-query";

import { isMeetingAccessFailure } from "./access";
import {
  endMeeting,
  getMeeting,
  joinMeeting,
  leaveMeeting,
  listMeetingRings,
  meetingRingInbox,
  removeMeetingParticipant,
} from "./api";
import { meetingKeys } from "./keys";
import type { QueryScope } from "@/queries/keys";

/** Keeps a snapshot unless the cache already holds a newer revision of the same call. */
export function storeMeetingSnapshot(client: QueryClient, key: QueryKey, next: MeetingSnapshot) {
  client.setQueryData<MeetingSnapshot>(key, (cached) =>
    supersedesMeetingSnapshot(cached, next) ? next : undefined,
  );
}

/**
 * A conversation's or thread's call. A joined session marks its read with `meetingParticipant`:
 * realtime hints from inside the call refresh only that read, and it polls every 15 s for safety.
 * Outside a call, hints keep it current and it polls only while realtime is down.
 */
export const meetingOptions = (
  scope: QueryScope,
  conversationId: string,
  participantId?: string,
  threadId?: string,
  live = false,
) =>
  queryOptions({
    queryKey: meetingKeys.meeting(scope, conversationId, threadId),
    queryFn: ({ signal }) =>
      getMeeting({ organizationId: scope.organizationId, conversationId, threadId }, signal),
    structuralSharing: (previous, next) => {
      // SAFETY: this query holds meeting snapshots only.
      const [cached, incoming] = [previous as MeetingSnapshot | undefined, next as MeetingSnapshot];
      return supersedesMeetingSnapshot(cached, incoming)
        ? replaceEqualDeep(cached, incoming)
        : cached;
    },
    retry: (failures, error) => failures < 1 && !isMeetingAccessFailure(error),
    meta: participantId ? { meetingParticipant: participantId } : undefined,
    staleTime: (query) =>
      live && !participantId && knownWithoutCall(query.state.data) ? Infinity : 0,
    refetchInterval: (query) =>
      isMeetingAccessFailure(query.state.error)
        ? false
        : meetingPollInterval(query.state.data, participantId, live),
    refetchIntervalInBackground: Boolean(participantId),
  });

export const meetingRingInboxOptions = (scope: QueryScope, live: boolean) =>
  queryOptions({
    queryKey: meetingKeys.ringInbox(scope),
    queryFn: ({ signal }) => meetingRingInbox(scope.organizationId, signal),
    refetchInterval: (query) =>
      live || isMeetingAccessFailure(query.state.error) ? false : 30_000,
    retry: false,
  });

export const meetingRingListOptions = (
  scope: QueryScope,
  conversationId: string,
  callId: string,
  live: boolean,
) =>
  queryOptions({
    queryKey: meetingKeys.ringList(scope, conversationId, callId),
    queryFn: ({ signal }) =>
      listMeetingRings({ organizationId: scope.organizationId, conversationId, callId }, signal),
    refetchInterval: (query) => {
      if (live || isMeetingAccessFailure(query.state.error)) return false;
      return query.state.data?.rings.some((ring) => ring.state === "pending") ? 10_000 : 60_000;
    },
    retry: false,
  });

/** Join, leave, end and remove. Each writes the snapshot it returns, unless a newer read won. */
export function useMeetingActions(
  scope: QueryScope,
  conversationId: string,
  threadId?: string,
  callId?: string,
) {
  const client = useQueryClient();
  const target = { organizationId: scope.organizationId, conversationId, threadId };
  const key = meetingKeys.meeting(scope, conversationId, threadId);
  const readCount = () => client.getQueryState(key)?.dataUpdateCount;
  const settle = async (snapshot: MeetingSnapshot, countBefore: number | undefined) => {
    const rings = meetingKeys.ringList(scope, conversationId);
    // A read that finished while this write waited for media cleanup may be newer.
    const raced = readCount() !== countBefore || client.isFetching({ queryKey: key, exact: true });
    if (raced) await client.invalidateQueries({ queryKey: key, exact: true });
    else storeMeetingSnapshot(client, key, snapshot);
    await client.invalidateQueries({ queryKey: rings });
  };
  return {
    join: useMutation({
      mutationFn: () => joinMeeting({ ...target, callId }),
      onSuccess: (result) => storeMeetingSnapshot(client, key, result.snapshot),
    }),
    leave: useMutation({
      mutationFn: (data: { callId: string; participantId: string }) =>
        leaveMeeting({ ...target, ...data }),
      onMutate: readCount,
      onSuccess: (snapshot, _data, countBefore) => settle(snapshot, countBefore),
    }),
    end: useMutation({
      mutationFn: (id: string) => endMeeting({ ...target, callId: id }),
      onMutate: readCount,
      onSuccess: (snapshot, _data, countBefore) => settle(snapshot, countBefore),
    }),
    remove: useMutation({
      mutationFn: (data: { callId: string; participantId: string }) =>
        removeMeetingParticipant({ ...target, ...data }),
      onMutate: readCount,
      onSuccess: (snapshot, _data, countBefore) => settle(snapshot, countBefore),
    }),
  };
}
