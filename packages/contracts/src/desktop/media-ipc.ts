import type { BridgeAPI } from "./ipc.ts";
import { z } from "zod";

export const channel = "substrate:media";
export const screenCaptureRequestChannel = "substrate:screen-capture-request";
export const methods = {
  beginScreenCapture: { input: z.undefined() },
  selectScreenCapture: {
    input: z.strictObject({
      requestId: z.uuid(),
      sourceId: z.string().min(1).max(1024).nullable(),
    }),
    output: z.boolean(),
  },
};
export type MediaMethods = BridgeAPI<typeof methods>;
