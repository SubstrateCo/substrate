import type { MeetingParticipant, MeetingSnapshot } from "@substrate/contracts/meetings";

import { QueryClient, QueryObserver } from "@tanstack/react-query";

import { meetingQueryOptions } from "./options";
import { meetingPresence, supersedesMeetingSnapshot, writeMeetingSnapshot } from "./snapshot-order";
import { describe, expect, test } from "bun:test";

function participant(id: string): MeetingParticipant {
  return {
    id,
    actorId: id,
    displayName: id,
    isHost: false,
    receiveAudio: true,
    sources: { microphone: true, camera: true, screen: false },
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

describe("supersedesMeetingSnapshot", () => {
  test("keeps the higher revision of the same call", () => {
    const newer = snapshot({ revision: 5, participants: ["self", "guest"] });
    const older = snapshot({ revision: 4, participants: ["self"] });
    expect(supersedesMeetingSnapshot(newer, older)).toBe(false);
    expect(supersedesMeetingSnapshot(older, newer)).toBe(true);
    expect(supersedesMeetingSnapshot(newer, newer)).toBe(true);
  });

  test("accepts what revisions cannot order", () => {
    const current = snapshot({ revision: 5 });
    expect(supersedesMeetingSnapshot(current, snapshot(null))).toBe(true);
    expect(supersedesMeetingSnapshot(current, snapshot({ id: "other", revision: 1 }))).toBe(true);
    expect(supersedesMeetingSnapshot(current, snapshot({}))).toBe(true);
    expect(supersedesMeetingSnapshot(undefined, snapshot({ revision: 1 }))).toBe(true);
  });
});

describe("meetingPresence", () => {
  const joined = { callId: "call", participantId: "self", revision: 5 };

  test("a later revision of the joined call without you proves you left", () => {
    expect(meetingPresence(snapshot({ revision: 6, participants: ["guest"] }), joined)).toBe(
      "absent",
    );
    expect(meetingPresence(snapshot({ revision: 6, participants: ["self"] }), joined)).toBe(
      "present",
    );
  });

  test("a stale snapshot from before the join cannot end the call on its own", () => {
    expect(meetingPresence(snapshot(null), joined)).toBe("unproven");
    expect(meetingPresence(snapshot({ revision: 4, participants: ["guest"] }), joined)).toBe(
      "unproven",
    );
    expect(meetingPresence(snapshot({ id: "other", revision: 9 }), joined)).toBe("unproven");
    expect(
      meetingPresence(snapshot({ participants: ["guest"] }), { ...joined, revision: undefined }),
    ).toBe("unproven");
  });
});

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
