import {
  mcpTools,
  toolCallPolicy,
  type ServerToolName,
  type ToolDefinition,
} from "@substrate/contracts/agent-tools/tools";
import { subscriptionLevelRules, type SubscriptionLevel } from "@substrate/contracts/agent-work";

import { needsLiveTurn } from "./handlers";
import type { ServerTurn } from "./turn";

const handoffIsQuiet =
  "A handoff turn saves its notes with save_handoff. It does not publish or change records.";
const routinesAreInteractive =
  "Change routines only in an interactive turn, when your owner asks for it.";
const routineWrites: ReadonlySet<ServerToolName> = new Set([
  "create_routine",
  "update_routine",
  "delete_routine",
]);

function writeGate(
  turn: Pick<ServerTurn, "handoff" | "kind"> & Partial<Pick<ServerTurn, "sessionKind">>,
  tool: ServerToolName,
) {
  if (turn.sessionKind === "memory")
    return "Memory reviews cannot call server tools. Use update_memory only.";
  if (turn.handoff) return handoffIsQuiet;
  if (turn.kind !== "unattended") return null;
  const definition: ToolDefinition = mcpTools[tool];
  if (definition.ownWork) return null;
  if (routineWrites.has(tool)) return routinesAreInteractive;
  if (definition.liveTurnOnly) return needsLiveTurn;
  return null;
}

function approvalNeeded(tool: ServerToolName) {
  return toolCallPolicy(tool, "agent") === "approval";
}

/** The agent's own subscription tools work at every level. */
const subscriptionTools: ReadonlySet<string> = new Set([
  "subscribe",
  "update_subscription",
  "unsubscribe",
  "list_subscriptions",
]);
/** A helper's turns are not subscription turns, so starting one would escape the level. */
const helperDelegation: ReadonlySet<ServerToolName> = new Set(["start_helper", "message_helper"]);

const refused = (level: SubscriptionLevel) => ({
  type: "refuse" as const,
  message: `This subscription runs at the ${level} level. ${subscriptionLevelRules[level]} Do not retry this call. Your owner can raise the level.`,
});

/**
 * What a subscription's level allows for one server tool call. refuse: the call fails. propose:
 * the call waits for the owner as a proposal. null: it runs as in other turns.
 */
function levelGate(
  level: SubscriptionLevel,
  tool: ServerToolName,
  /** elsewhere: a reply that names another place than the subscription's destination. */
  call: { elsewhere?: boolean } = {},
): { type: "refuse"; message: string } | { type: "propose" } | null {
  const definition: ToolDefinition = mcpTools[tool];
  if (subscriptionTools.has(tool) || definition.readOnly || level === "act") return null;
  if (tool === "reply") {
    if (level === "observe") return refused(level);
    return call.elsewhere ? refused(level) : null;
  }
  if (helperDelegation.has(tool)) return refused(level);
  if (definition.ownWork) return level === "observe" ? refused(level) : null;
  if (level !== "propose" || definition.liveTurnOnly) return refused(level);
  return { type: "propose" };
}

export type ToolDecision =
  | { type: "execute" }
  | { type: "propose" }
  | { type: "refuse"; message: string };

/** Resolve mode, subscription authority and approval before executing or replaying a call. */
export function decideToolCall(
  turn: Pick<ServerTurn, "handoff" | "kind" | "sessionKind">,
  tool: ServerToolName,
  options: { level?: SubscriptionLevel | null; elsewhere?: boolean } = {},
): ToolDecision {
  const level = options.level ? levelGate(options.level, tool, options) : null;
  if (level?.type === "refuse") return level;
  if (turn.sessionKind === "memory" || !mcpTools[tool].readOnly) {
    const blocked = writeGate(turn, tool);
    if (blocked) return { type: "refuse", message: blocked };
  }
  return approvalNeeded(tool) || level?.type === "propose"
    ? { type: "propose" }
    : { type: "execute" };
}
