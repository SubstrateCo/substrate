import type { BridgeAPI } from "../desktop/ipc.ts";
import { presenceActivityMessage, presenceWatchMessage } from "../presence/index.ts";
import { organizationId } from "../workspace.ts";
import { realtimeViewingMessage } from "./protocol.ts";
import { z } from "zod";

export const realtimeChannel = "substrate:realtime";
export const realtimeConnectInput = z.strictObject({
  organizationId: organizationId.nullable(),
});
export const presenceActivityInput = presenceActivityMessage.omit({ type: true });
export const presenceWatchInput = presenceWatchMessage
  .omit({ type: true })
  .extend({ refresh: z.boolean().optional() });
export const viewingInput = realtimeViewingMessage.omit({ type: true });
export const realtimeMethods = {
  connect: { input: realtimeConnectInput },
  disconnect: { input: z.undefined() },
  setPresenceActivity: { input: presenceActivityInput },
  watchPresence: { input: presenceWatchInput },
  setViewing: { input: viewingInput },
};
export type RealtimeMethods = BridgeAPI<typeof realtimeMethods>;
