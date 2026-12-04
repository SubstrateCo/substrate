import { meetingReceiverDemand } from "./meeting-receiver-demand";
import { describe, expect, test } from "bun:test";

describe("meeting receiver demand", () => {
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

  test("withdraws remote screens while sharing locally, keeping audio and visible cameras", () => {
    expect(
      meetingReceiverDemand(["self", "visible", "offscreen"], "self", ["visible"], true, {
        localSharing: true,
        activeScreenParticipantIds: ["visible"],
      }),
    ).toEqual([
      { participantId: "visible", source: "microphone" },
      { participantId: "visible", source: "camera" },
      { participantId: "offscreen", source: "microphone" },
    ]);
  });

  test("receives only the first active remote screen, ignoring local and absent sharers", () => {
    expect(
      meetingReceiverDemand(["self", "first", "second"], "self", [], true, {
        activeScreenParticipantIds: ["self", "absent", "second", "first"],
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
