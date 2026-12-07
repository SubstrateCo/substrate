import type { DesktopMediaAPI } from "@substrate/contracts/desktop/media";
import type { MeetingMediaEnvironment } from "@substrate/contracts/meetings/media/types";

/** The browser's capture devices, with the desktop app's screen picker when it has one. */
export function browserMediaEnvironment(): MeetingMediaEnvironment {
  const desktopWindow: Window & { readonly substrateMedia?: DesktopMediaAPI } = window;
  const bridge = desktopWindow.substrateMedia;
  return {
    devices: navigator.mediaDevices,
    beginScreenCapture: bridge ? () => bridge.beginScreenCapture() : undefined,
    getScreenCaptureFailure: bridge ? () => bridge.getScreenCaptureFailure() : undefined,
  };
}
