import type { ScreenCaptureFailure } from "@substrate/contracts/desktop/media-ipc";

import type { MediaSource } from "./types";

const captureMessages: Record<Exclude<ScreenCaptureFailure, "cancelled"> | "busy", string> = {
  busy: "Another screen share is being set up. Finish or cancel it, then try again.",
  interrupted: "Screen sharing was interrupted. Click Share screen to try again.",
  "invalid-source": "The selected screen or window is no longer available. Choose another source.",
  "timed-out": "Screen selection timed out. Click Share screen to try again.",
  "no-sources": "No screens or windows are available to share.",
  "permission-denied":
    "Allow screen recording for Substrate in system privacy settings, then try again.",
  unavailable:
    "Could not list screens and windows. Check screen recording permissions and try again.",
};

const sourceLabels: Record<MediaSource, string> = {
  microphone: "Microphone",
  camera: "Camera",
  screen: "Screen recording",
};

export const screenCaptureError = (failure: keyof typeof captureMessages) =>
  new Error(captureMessages[failure]);

export function meetingMediaError(
  // oxlint-disable-next-line deslop/no-unknown-parameters -- Browser media promises may reject with non-Error values. Narrow them here before reading the message.
  error: unknown,
  source?: MediaSource,
  fallback = "Couldn’t update meeting media.",
): string {
  if (!(error instanceof Error)) return fallback;
  if (!(error instanceof DOMException)) return error.message;
  const device = source ? sourceLabels[source] : "Microphone or camera";
  switch (error.name) {
    case "NotAllowedError":
    case "SecurityError":
      return `${device} access was denied or cancelled. Allow access in your system privacy settings, then try again.`;
    case "NotFoundError":
    case "DevicesNotFoundError":
      return `${device} was not found. Connect a device or join with it turned off.`;
    case "NotReadableError":
    case "TrackStartError":
      return "This device is busy or unavailable. Close other apps using it, or choose another device.";
    case "OverconstrainedError":
      return "The selected device is unavailable. Choose another device in Device settings.";
    default:
      return error.message;
  }
}
