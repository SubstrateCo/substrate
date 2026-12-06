import type { BridgeAPI } from "../desktop/ipc.ts";
import { presenceClientMessage } from "../presence/index.ts";
import { realtimeViewingMessage } from "./protocol.ts";
import { z } from "zod";

export const channel = "substrate:realtime";
export const realtimeConnectInput = z.object({
  organizationId: z.string().min(1).max(200).nullable(),
});
export const presenceActivityInput = presenceClientMessage.options[0].omit({ type: true });
export const presenceWatchInput = presenceClientMessage.options[1]
  .omit({ type: true })
  .extend({ refresh: z.boolean().optional() });
export const viewingInput = realtimeViewingMessage.omit({ type: true });
export const methods = {
  connect: { input: realtimeConnectInput },
  disconnect: { input: z.undefined() },
  setPresenceActivity: { input: presenceActivityInput },
  watchPresence: { input: presenceWatchInput },
  setViewing: { input: viewingInput },
};
export type RealtimeMethods = BridgeAPI<typeof methods>;
