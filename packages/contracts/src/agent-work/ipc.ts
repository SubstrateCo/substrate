import { bridgeOutput, type BridgeAPI } from "../desktop/ipc.ts";
import type { AgentHomedHere, AgentTurnRunView, UsageReport } from "./desktop.ts";
import type { MemoryEntry } from "./memory.ts";
import { memoryText } from "./memory.ts";
import type { TurnEventView } from "./sessions/turns.ts";
import { z } from "zod";

export const channel = "substrate:agent-work";
const id = z.uuid();
export const methods = {
  usage: {
    input: z.object({
      organizationId: z.string().min(1),
      days: z.union([z.literal(1), z.literal(7), z.literal(30), z.literal(90)]),
    }),
    output: bridgeOutput<UsageReport>(),
  },
  "memory.list": { input: id, output: bridgeOutput<MemoryEntry[]>() },
  "memory.update": {
    input: z.tuple([id, memoryText]),
  },
  "memory.remove": { input: id },
  /** Transcript events of a server turn that ran here, after a seq. */
  turnEvents: {
    input: z.tuple([id, z.number().int().min(0).optional()]),
    output: bridgeOutput<TurnEventView[]>(),
  },
  /** The attempts of a server turn that ran here, oldest first. Empty for other turns. */
  turnRuns: { input: id, output: bridgeOutput<AgentTurnRunView[]>() },
  /** The agents homed on this desktop, while agent work runs here. */
  homedAgents: { input: z.undefined(), output: bridgeOutput<AgentHomedHere[]>() },
};
export type AgentWorkMethods = BridgeAPI<typeof methods>;
