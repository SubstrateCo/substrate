import type { MediaMethods } from "./media-ipc.ts";

export interface ScreenCaptureRequest {
  requestId: string;
  sources: { id: string; name: string; thumbnail: string }[];
  systemAudio: false;
}

export interface DesktopMediaAPI extends MediaMethods {
  onScreenCaptureRequest(callback: (request: ScreenCaptureRequest) => void): () => void;
}
