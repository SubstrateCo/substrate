import { mediaDevicePreference, setMediaDevicePreference } from "./media";
import { expect, it } from "bun:test";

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
