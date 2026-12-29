import type { MeetingSnapshot } from "@substrate/contracts/meetings";

import {
  cameraQuality,
  createReceiverDemandWriter,
  mediaFromSnapshot,
  meetingReceiverDemand,
} from "./demand";
import type { MeetingMediaDemand, ReceiverDemand } from "./types";
import { describe, expect, test } from "bun:test";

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
        sources: { microphone: true, camera: true, screen: false },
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
        sources: { microphone: true, camera: true, screen: false },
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
    publications: [{ id: "other-camera", participantId: "other", source: "camera", enabled: true }],
  });
});

test("an unavailable snapshot cannot retain prior publication authority or remote tracks", () => {
  expect(mediaFromSnapshot({ ...snapshot, availability: "unavailable" }, "self")).toEqual({
    demand: { microphone: false, camera: false, screen: false },
    publications: [],
  });
});

test("a delayed narrow-stage heartbeat cannot overwrite restored camera demand", async () => {
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let persisted: ReceiverDemand[] = [];
  let first = true;
  const write = createReceiverDemandWriter(async (readLatest) => {
    const payload = readLatest().receivers;
    if (first) {
      first = false;
      started.resolve();
      await release.promise;
    }
    persisted = payload;
  });
  const sources = { microphone: false, camera: false, screen: false };
  const narrow = write([{ participantId: "other", source: "microphone" }], [], sources);
  await started.promise;
  const restored: ReceiverDemand[] = [
    { participantId: "other", source: "microphone" },
    { participantId: "other", source: "camera" },
  ];
  const visibilityChange = write(restored, [], sources);
  const heartbeat = write(restored, [], sources);
  release.resolve();
  await Promise.all([narrow, visibilityChange, heartbeat]);
  expect(persisted).toEqual(restored);
});

test("a heartbeat waiting behind another signaling request uses demand current at dispatch", async () => {
  const dispatch = Promise.withResolvers<void>();
  const transmitted: MeetingMediaDemand[] = [];
  const write = createReceiverDemandWriter(async (readLatest) => {
    await dispatch.promise;
    transmitted.push(readLatest());
  });
  const sources = { microphone: false, camera: false, screen: false };
  const queuedNarrow = write([], [], sources);
  const camera: ReceiverDemand[] = [{ participantId: "other", source: "camera" }];
  const restored = write(camera, ["camera-track"], sources);
  dispatch.resolve();
  await Promise.all([queuedNarrow, restored]);
  const latest = { receivers: camera, sending: ["camera-track"], sources };
  expect(transmitted).toEqual([latest, latest]);
});

test("a failed heartbeat rejects its caller without blocking the next demand update", async () => {
  const failure = new Error("Signaling unavailable");
  const transmitted: MeetingMediaDemand[] = [];
  let attempts = 0;
  const write = createReceiverDemandWriter(async (readLatest) => {
    if (++attempts === 1) throw failure;
    transmitted.push(readLatest());
  });
  const sources = { microphone: false, camera: true, screen: false };
  const failed = write([], [], sources).catch((error: Error) => error);
  const receivers: ReceiverDemand[] = [{ participantId: "other", source: "camera" }];
  const restored = write(receivers, ["camera-track"], sources);
  expect(await failed).toBe(failure);
  await restored;
  expect(transmitted).toEqual([{ receivers, sending: ["camera-track"], sources }]);
});

describe("meeting receiver demand", () => {
  test("explicit screen visibility skips the active sharer fallback", () => {
    let reads = 0;
    const demand = meetingReceiverDemand(["self", "guest"], "self", [], true, {
      visibleScreenParticipantIds: [],
      get activeScreenParticipantIds() {
        reads++;
        return ["guest"];
      },
    });
    expect(demand).toEqual([{ participantId: "guest", source: "microphone" }]);
    expect(reads).toBe(0);
  });
  test("carries tile quality only on camera demands", () => {
    expect(
      meetingReceiverDemand(["other"], "self", ["other"], true, {
        cameraQualities: { other: "low" },
      }),
    ).toEqual([
      { participantId: "other", source: "microphone" },
      { participantId: "other", source: "camera", quality: "low" },
      { participantId: "other", source: "screen" },
    ]);
  });
  test("receives all other people's audio but only visible cameras", () => {
    const demand = meetingReceiverDemand(
      ["self", "visible", "offscreen"],
      "self",
      ["visible"],
      true,
    );
    expect(demand).toEqual([
      { participantId: "visible", source: "microphone" },
      { participantId: "visible", source: "camera" },
      { participantId: "visible", source: "screen" },
      { participantId: "offscreen", source: "microphone" },
      { participantId: "offscreen", source: "screen" },
    ]);
  });

  test("withdraws all visual demand when minimized or hidden, without dropping audio", () => {
    expect(meetingReceiverDemand(["self", "other"], "self", ["self", "other"], false)).toEqual([
      { participantId: "other", source: "microphone" },
    ]);
  });

  test("never asks to receive the local participant's own tracks", () => {
    expect(meetingReceiverDemand(["self"], "self", ["self"], true)).toEqual([]);
  });

  test("receives other screens alongside the local share, keeping audio and visible cameras", () => {
    expect(
      meetingReceiverDemand(["self", "visible", "offscreen"], "self", ["visible"], true, {
        activeScreenParticipantIds: ["visible"],
      }),
    ).toEqual([
      { participantId: "visible", source: "microphone" },
      { participantId: "visible", source: "camera" },
      { participantId: "visible", source: "screen" },
      { participantId: "offscreen", source: "microphone" },
    ]);
  });

  test("receives every active remote screen, ignoring local and absent sharers", () => {
    expect(
      meetingReceiverDemand(["self", "first", "second"], "self", [], true, {
        activeScreenParticipantIds: ["self", "absent", "second", "first"],
      }),
    ).toEqual([
      { participantId: "first", source: "microphone" },
      { participantId: "first", source: "screen" },
      { participantId: "second", source: "microphone" },
      { participantId: "second", source: "screen" },
    ]);
  });

  test("focus receives only the selected share without dropping other participants' audio", () => {
    expect(
      meetingReceiverDemand(["self", "first", "second"], "self", [], true, {
        activeScreenParticipantIds: ["first", "second"],
        visibleScreenParticipantIds: ["second"],
      }),
    ).toEqual([
      { participantId: "first", source: "microphone" },
      { participantId: "second", source: "microphone" },
      { participantId: "second", source: "screen" },
    ]);
  });

  test("requests screens from all remote participants when nobody is sharing", () => {
    expect(
      meetingReceiverDemand(["self", "first", "second"], "self", [], true, {
        activeScreenParticipantIds: [],
      }),
    ).toEqual([
      { participantId: "first", source: "microphone" },
      { participantId: "first", source: "screen" },
      { participantId: "second", source: "microphone" },
      { participantId: "second", source: "screen" },
    ]);
  });
});

test("filmstrip-only cameras use low quality and the staged camera uses high", () => {
  expect(cameraQuality("other", "focused", false, 900)).toBe("low");
  expect(cameraQuality("focused", "focused", false, 100)).toBe("high");
  expect(cameraQuality("focused", "focused", true, 900)).toBe("low");
});

test("grid cameras switch quality at 360 CSS pixels", () => {
  expect(cameraQuality("camera", null, false, 359)).toBe("low");
  expect(cameraQuality("camera", null, false, 360)).toBe("high");
  expect(cameraQuality("camera", null, false, 720)).toBe("high");
});
