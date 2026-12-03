import type { DesktopMediaAPI } from "@substrate/contracts/desktop/media";

import type { MeetingMediaEnvironment } from "./types";

export function browserMediaEnvironment(
  iceServers: RTCIceServer[] = [{ urls: "stun:stun.cloudflare.com:3478" }],
): MeetingMediaEnvironment {
  const desktopWindow: Window & { readonly substrateMedia?: DesktopMediaAPI } = window;
  const bridge = desktopWindow.substrateMedia;
  return {
    devices: navigator.mediaDevices,
    beginScreenCapture: bridge ? () => bridge.beginScreenCapture() : undefined,
    getScreenCaptureFailure: bridge ? () => bridge.getScreenCaptureFailure() : undefined,
    createPeerConnection: (configuredServers) =>
      new RTCPeerConnection({
        iceServers: configuredServers ?? iceServers,
        bundlePolicy: "max-bundle",
      }),
  };
}
