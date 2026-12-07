import type { ScreenCaptureFailure } from "../../desktop/media/media.ts";

/**
 * The name of a capture failure. Browsers reject with a `DOMException`; React Native WebRTC
 * rejects with a plain object that carries the same names.
 */
export function errorName(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null || !("name" in error)) return undefined;
  return typeof error.name === "string" ? error.name : undefined;
}

export function screenCaptureError(
  failure: Exclude<ScreenCaptureFailure, "cancelled"> | "busy",
): Error {
  const messages = {
    busy: "Another screen share is being set up. Finish or cancel it, then try again.",
    interrupted: "Screen sharing was interrupted. Click Share screen to try again.",
    "invalid-source":
      "The selected screen or window is no longer available. Choose another source.",
    "timed-out": "Screen selection timed out. Click Share screen to try again.",
    "no-sources": "No screens or windows are available to share.",
    "permission-denied":
      "Allow screen recording for Substrate in system privacy settings, then try again.",
    unavailable:
      "Could not list screens and windows. Check screen recording permissions and try again.",
  };
  return new Error(messages[failure]);
}

export function meetingMediaError(
  error: Error,
  source?: "microphone" | "camera" | "screen",
): string {
  let device = "Microphone or camera";
  if (source === "microphone") device = "Microphone";
  if (source === "camera") device = "Camera";
  if (source === "screen") device = "Screen recording";
  const name = errorName(error);
  if (name === "NotAllowedError" || name === "SecurityError")
    return `${device} access was denied or cancelled. Allow access in your system privacy settings, then try again.`;
  if (name === "NotFoundError" || name === "DevicesNotFoundError")
    return `${device} was not found. Connect a device or join with it turned off.`;
  if (name === "NotReadableError" || name === "TrackStartError")
    return "This device is busy or unavailable. Close other apps using it, or choose another device.";
  if (name === "OverconstrainedError")
    return "The selected device is unavailable. Choose another device in Device settings.";
  return error.message;
}
