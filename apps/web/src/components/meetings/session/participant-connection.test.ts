import { participantConnection } from "./participant-connection";
import { describe, expect, test } from "bun:test";

const cameraTrack = { id: "camera", participantId: "guest", kind: "video" as const };
const audioTrack = { id: "audio", participantId: "guest", kind: "audio" as const };
const receivedCamera = {
  publication: { id: "camera", participantId: "guest", source: "camera" as const, enabled: true },
};

describe("participantConnection", () => {
  test("shows your own meeting connection only on your tile", () => {
    expect(participantConnection("self", "self", "reconnecting", [], [])).toBe("reconnecting");
    expect(participantConnection("self", "self", "connecting", [], [])).toBe("connecting");
    expect(participantConnection("guest", "self", "reconnecting", [], [])).toBeUndefined();
  });

  test("leaves the error state to the reconnect notice", () => {
    expect(participantConnection("self", "self", "error", [], [])).toBeUndefined();
  });

  test("shows connecting on a tile whose published camera has not arrived", () => {
    expect(participantConnection("guest", "self", "connected", [cameraTrack], [])).toBe(
      "connecting",
    );
    expect(
      participantConnection("guest", "self", "connected", [cameraTrack], [receivedCamera]),
    ).toBeUndefined();
  });

  test("shows reconnecting over a last frame kept until its replacement arrives", () => {
    expect(
      participantConnection(
        "guest",
        "self",
        "connected",
        [cameraTrack],
        [{ ...receivedCamera, stale: true }],
      ),
    ).toBe("reconnecting");
  });

  test("does not show connecting for a participant without a camera", () => {
    expect(participantConnection("guest", "self", "connected", [audioTrack], [])).toBeUndefined();
  });
});
