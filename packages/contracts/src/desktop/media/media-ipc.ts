import type { BridgeAPI } from "../ipc.ts";
import { z } from "zod";

export const channel = "substrate:media";
export const screenCaptureRequestChannel = "substrate:screen-capture-request";
export const screenCaptureEndedChannel = "substrate:screen-capture-ended";
const screenCaptureFailure = z.enum([
  "cancelled",
  "interrupted",
  "invalid-source",
  "timed-out",
  "no-sources",
  "permission-denied",
  "unavailable",
]);
export type ScreenCaptureFailure = z.output<typeof screenCaptureFailure>;

export interface ScreenCaptureRequest {
  requestId: string;
  sources: { id: string; kind: "screen" | "window"; name: string; thumbnail: string }[];
  systemAudio: false;
}

export const methods = {
  /** False when another screen capture request is still pending. */
  beginScreenCapture: { input: z.undefined(), output: z.boolean() },
  getScreenCaptureFailure: { input: z.undefined(), output: screenCaptureFailure.nullable() },
  selectScreenCapture: {
    input: z.strictObject({
      requestId: z.uuid(),
      sourceId: z.string().min(1).max(1024).nullable(),
    }),
    output: z.boolean(),
  },
};
export interface DesktopMediaAPI extends BridgeAPI<typeof methods> {
  onScreenCaptureRequest(callback: (request: ScreenCaptureRequest) => void): () => void;
  onScreenCaptureEnded(callback: (requestId: string) => void): () => void;
}
