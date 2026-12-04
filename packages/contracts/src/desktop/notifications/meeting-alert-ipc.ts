import type { BridgeAPI } from "../ipc.ts";
import { z } from "zod";

export const channel = "substrate:meeting-alert";
export const methods = {
  setIncoming: {
    input: z.object({ organizationId: z.uuid(), ringId: z.uuid() }).nullable(),
  },
};
export type DesktopMeetingAlertAPI = BridgeAPI<typeof methods>;
