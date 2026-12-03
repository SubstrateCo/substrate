import {
  mediaAudioConstraints,
  mediaDevicePreference,
  mediaInputConstraint,
  mediaVideoConstraints,
  mediaScreenConstraints,
  resolveMediaDeviceId,
  setMediaDevicePreference,
} from "./media";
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

it("persists choices per signed-in user, including when the preference is reopened", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const items = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => items.set(key, value),
      removeItem: (key: string) => items.delete(key),
    },
  });
  try {
    setMediaDevicePreference("media-ada", "microphoneId", "private-mic");
    expect(mediaDevicePreference("media-ada").read().microphoneId).toBe("private-mic");
    expect(mediaDevicePreference("media-grace").read().microphoneId).toBe("");
    expect(items.get("substrate:media-ada:media-devices")).toContain("private-mic");
    expect(items.has("substrate:media-grace:media-devices")).toBe(false);
  } finally {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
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
