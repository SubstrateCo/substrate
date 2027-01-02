import { z } from "zod";

export const saveAgentTriggersInput = z.union([
  z.strictObject({ agentId: z.uuid(), proactiveEnabled: z.boolean() }),
  z.strictObject({ agentId: z.uuid(), deviceId: z.uuid(), backgroundPaused: z.boolean() }),
  z.strictObject({ agentId: z.uuid(), deviceId: z.uuid(), oneTaskAtATime: z.boolean() }),
]);
export type SaveAgentTriggersInput = z.input<typeof saveAgentTriggersInput>;
