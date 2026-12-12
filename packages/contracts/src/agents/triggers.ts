import { z } from "zod";

/** Message activation and passive thread-context settings. */
export const agentTriggerKinds = ["direct_message", "mention", "thread_reply"] as const;
export type AgentTriggerKind = (typeof agentTriggerKinds)[number];

function everyKind<const T extends readonly AgentTriggerKind[]>(
  kinds: T & ([Exclude<AgentTriggerKind, T[number]>] extends [never] ? unknown : never),
) {
  return kinds;
}

/** One wake per owner message: the first kind here that matches wins. */
export const agentTriggerPrecedence = everyKind(["mention", "direct_message", "thread_reply"]);

export const activity = z.enum(["request", "assigned", "proactive"]);
export const autonomy = z.enum(["suggest", "prepare", "act"]);

export const saveAgentTriggersInput = z.union([
  z.strictObject({ agentId: z.uuid(), activity }),
  z.strictObject({ agentId: z.uuid(), autonomy }),
  z.strictObject({ agentId: z.uuid(), deviceId: z.uuid(), backgroundPaused: z.boolean() }),
]);
export type SaveAgentTriggersInput = z.input<typeof saveAgentTriggersInput>;
