import {
  mediaAudioConstraints,
  mediaInputConstraint,
  mediaScreenConstraints,
  mediaVideoConstraints,
  resolveMediaDeviceId,
} from "./constraints.ts";
import { describe, expect, it } from "bun:test";

it("caps camera capture and preserves the selected device", () => {
  const constraints = {
    width: { ideal: 1280, max: 1280 },
    height: { ideal: 720, max: 720 },
    frameRate: { ideal: 24, max: 30 },
  };
  expect(mediaVideoConstraints("")).toEqual(constraints);
  expect(mediaVideoConstraints("camera")).toEqual({
    ...constraints,
    deviceId: { exact: "camera" },
  });
});

it("caps screen capture resolution and frame rate", () => {
  expect(mediaScreenConstraints()).toEqual({
    width: { max: 1920 },
    height: { max: 1080 },
    frameRate: { ideal: 15, max: 15 },
  });
});

it("defaults noise suppression on and keeps echo control internal", () => {
  expect(mediaAudioConstraints("")).toEqual({
    noiseSuppression: true,
    echoCancellation: true,
    autoGainControl: true,
  });
  expect(mediaAudioConstraints("mic", false).noiseSuppression).toBe(false);
});

describe("media device fallback", () => {
  const devices = [
    { kind: "audioinput" as const, deviceId: "mic" },
    { kind: "videoinput" as const, deviceId: "camera" },
  ];

  it("uses the default for an unplugged device without requesting its stale exact ID", () => {
    const resolved = resolveMediaDeviceId("unplugged", "audioinput", devices);
    expect(resolved).toBe("");
    expect(mediaInputConstraint(resolved)).toBe(true);
  });

  it("uses a saved device only when the same kind is available", () => {
    expect(resolveMediaDeviceId("mic", "audioinput", devices)).toBe("mic");
    expect(resolveMediaDeviceId("mic", "videoinput", devices)).toBe("");
    expect(mediaInputConstraint("mic")).toEqual({ deviceId: { exact: "mic" } });
  });
});
