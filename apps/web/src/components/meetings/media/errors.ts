import type { ScreenCaptureFailure } from "@substrate/contracts/desktop/media-ipc";

import type { MediaSource } from "./types";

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
  // oxlint-disable-next-line deslop/no-unknown-parameters -- Browser media promises may reject with non-Error values. Narrow them here before reading the message.
  error: unknown,
  source?: MediaSource,
  fallback = "Couldn’t update meeting media.",
): string {
  if (!(error instanceof Error)) return fallback;
  let device = "Microphone or camera";
  if (source === "microphone") device = "Microphone";
  if (source === "camera") device = "Camera";
  if (source === "screen") device = "Screen recording";
  if (error instanceof DOMException) {
    if (error.name === "NotAllowedError" || error.name === "SecurityError")
      return `${device} access was denied or cancelled. Allow access in your system privacy settings, then try again.`;
    if (error.name === "NotFoundError" || error.name === "DevicesNotFoundError")
      return `${device} was not found. Connect a device or join with it turned off.`;
    if (error.name === "NotReadableError" || error.name === "TrackStartError")
      return "This device is busy or unavailable. Close other apps using it, or choose another device.";
    if (error.name === "OverconstrainedError")
      return "The selected device is unavailable. Choose another device in Device settings.";
  }
  return error.message;
}
