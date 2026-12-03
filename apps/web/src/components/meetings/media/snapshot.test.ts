import type { MeetingSnapshot } from "@substrate/contracts/meetings";

import { mediaFromSnapshot } from "./snapshot";
import { expect, test } from "bun:test";

const snapshot: MeetingSnapshot = {
  availability: "available",
  conversationId: "conversation",
  call: {
    id: "call",
    hostActorId: "host",
    startedAt: "2026-12-01T12:00:00.000Z",
    participants: [
      {
        id: "self",
        actorId: "self-actor",
        displayName: "Self",
        isHost: true,
        receiveAudio: true,
        receiveVideo: true,
        receiveScreen: true,
        publishKinds: ["audio"],
      },
      {
        id: "other",
        actorId: "other-actor",
        displayName: "Other",
        isHost: false,
        receiveAudio: true,
        receiveVideo: true,
        receiveScreen: true,
        publishKinds: [],
      },
    ],
    tracks: [
      { id: "own-camera", participantId: "self", kind: "video" },
      { id: "other-camera", participantId: "other", kind: "video" },
    ],
  },
};

test("only server publishKinds authorize publication, not membership or broad receiver flags", () => {
  expect(mediaFromSnapshot(snapshot, "self")).toEqual({
    demand: { microphone: true, camera: false, screen: false },
    publications: [{ id: "other-camera", participantId: "other", source: "camera" }],
  });
});

test("an unavailable snapshot cannot retain prior publication authority or remote tracks", () => {
  expect(mediaFromSnapshot({ ...snapshot, availability: "unavailable" }, "self")).toEqual({
    demand: { microphone: false, camera: false, screen: false },
    publications: [],
  });
});
