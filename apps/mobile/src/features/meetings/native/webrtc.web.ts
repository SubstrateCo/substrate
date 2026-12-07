import type { NativeWebRTC } from "./types";

/** The Expo web preview has no native WebRTC module; calls stay unavailable there. */
export function nativeWebRTC(): NativeWebRTC | null {
  return null;
}
