import type { MediaMethods, screenCaptureFailure } from "./media-ipc.ts";
import type { z } from "zod";

export type ScreenCaptureFailure = z.output<typeof screenCaptureFailure>;

export interface ScreenCaptureRequest {
  requestId: string;
  sources: { id: string; kind: "screen" | "window"; name: string; thumbnail: string }[];
  systemAudio: false;
}

export interface DesktopMediaAPI extends MediaMethods {
  onScreenCaptureRequest(callback: (request: ScreenCaptureRequest) => void): () => void;
}
