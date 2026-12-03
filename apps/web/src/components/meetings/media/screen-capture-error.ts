import type { ScreenCaptureFailure } from "@substrate/contracts/desktop/media";

export function screenCaptureError(failure: Exclude<ScreenCaptureFailure, "cancelled">): Error {
  const messages = {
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
