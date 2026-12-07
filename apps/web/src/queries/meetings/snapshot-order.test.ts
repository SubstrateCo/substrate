import type { MeetingParticipant, MeetingSnapshot } from "@substrate/contracts/meetings";

import { QueryClient, QueryObserver } from "@tanstack/react-query";

import { meetingQueryOptions } from "./options";
import { writeMeetingSnapshot } from "./snapshot-order";
import { expect, test } from "bun:test";

function participant(id: string): MeetingParticipant {
  return {
    id,
    actorId: id,
    displayName: id,
    isHost: false,
    receiveAudio: true,
    receiveVideo: true,
    receiveScreen: true,
    publishKinds: [],
  };
}
function snapshot(
  call: { id?: string; revision?: number; participants?: string[] } | null,
): MeetingSnapshot {
  return {
    availability: "available",
    conversationId: "conversation",
    call: call && {
      id: call.id ?? "call",
      hostActorId: "host",
      startedAt: "2026-12-02T00:00:00.000Z",
      revision: call.revision,
      participants: (call.participants ?? []).map(participant),
      tracks: [],
    },
  };
}

test("a GET that started before a newer heartbeat cannot replace its snapshot", async () => {
  const client = new QueryClient();
  const options = meetingQueryOptions("org", "conversation", "self");
  const older = snapshot({ revision: 4, participants: ["self"] });
  const newer = snapshot({ revision: 5, participants: ["self", "guest"] });
  client.setQueryData(options.queryKey, older);
  const read = Promise.withResolvers<MeetingSnapshot>();
  const observer = new QueryObserver(client, {
    ...options,
    staleTime: Infinity,
    queryFn: () => read.promise,
  });
  const unsubscribe = observer.subscribe(() => {});
  try {
    const refetch = observer.refetch();
    writeMeetingSnapshot(client, options.queryKey, newer);
    writeMeetingSnapshot(client, options.queryKey, older);
    read.resolve(older);
    await refetch;
    expect(observer.getCurrentResult().data).toEqual(newer);
  } finally {
    unsubscribe();
    client.clear();
  }
});
