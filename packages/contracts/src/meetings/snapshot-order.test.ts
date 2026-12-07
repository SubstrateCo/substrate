import type { MeetingParticipant, MeetingSnapshot } from "./meetings.ts";
import { meetingPresence, supersedesMeetingSnapshot } from "./snapshot-order.ts";
import { describe, expect, test } from "bun:test";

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
