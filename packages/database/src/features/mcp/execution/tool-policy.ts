import {
  mcpTools,
  toolCallPolicy,
  type McpInput,
  type ServerToolName,
  type ToolDefinition,
} from "@substrate/contracts/agent-tools/tools";

import { needsLiveTurn } from "../handlers";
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
  if ((tool === "create_agent" || tool === "update_agent") && turn.kind !== "interactive")
    return "Create or change agents only in an interactive turn.";
  if (turn.kind !== "unattended") return null;
  const definition: ToolDefinition = mcpTools[tool];
  if (definition.ownWork) return null;
  if (routineWrites.has(tool)) return routinesAreInteractive;
  if (definition.liveTurnOnly) return needsLiveTurn;
  return null;
}

const subscriptionEdits: ReadonlySet<ServerToolName> = new Set([
  "subscribe",
  "update_subscription",
  "unsubscribe",
]);

type PolicyTurn = Pick<
  ServerTurn,
  | "handoff"
  | "kind"
  | "sessionKind"
  | "proactiveEnabled"
  | "privateDestination"
  | "needsReportApproval"
  | "review"
  | "addressed"
  | "watch"
  | "sourceThreads"
> &
  Partial<Pick<ServerTurn, "destination">>;

const reviewOnly = {
  type: "refuse",
  message: "A review can only maintain subscriptions and send a private digest.",
} as const;

export type ToolDecision =
  | { type: "execute" }
  | { type: "report" }
  | { type: "digest" }
  | { type: "propose" }
  | { type: "refuse"; message: string };

/** Resolve mode and approval before executing or replaying a call. */
export function decideToolCall(
  turn: PolicyTurn,
  tool: ServerToolName,
  reply?: Pick<McpInput<"reply">, "to" | "topLevel">,
  ownerInstruction = false,
  stopOnCompletion = false,
): ToolDecision {
  const redirected = reply?.to || reply?.topLevel;
  const definition: ToolDefinition = mcpTools[tool];
  if (turn.sessionKind === "memory" || !definition.readOnly) {
    const blocked = writeGate(turn, tool);
    if (blocked) return { type: "refuse", message: blocked };
  }
  if (tool === "subscribe" && stopOnCompletion) {
    const privateRequest =
      turn.kind === "interactive" && turn.sessionKind === "dm" && turn.privateDestination;
    if (privateRequest && (turn.addressed || ownerInstruction)) return { type: "propose" };
    return { type: "refuse", message: "Stopping on completion requires a private owner request." };
  }
  if (turn.review) {
    if (tool === "reply")
      return turn.privateDestination && !redirected ? { type: "digest" } : reviewOnly;
    if (
      tool === "list_subscriptions" ||
      (subscriptionEdits.has(tool) &&
        (tool !== "subscribe" || turn.review === "setup" || turn.proactiveEnabled !== false)) ||
      (turn.review === "setup" && definition.readOnly)
    )
      return { type: "execute" };
    return reviewOnly;
  }
  if (toolCallPolicy(tool, "agent") === "approval") return { type: "propose" };
  const savedWork = turn.sessionKind === "routine" || turn.sessionKind === "subscription";
  const requested = savedWork || turn.sessionKind === "task" || turn.addressed || ownerInstruction;
  if (!requested && turn.proactiveEnabled === false && (tool === "subscribe" || tool === "wake_me"))
    return {
      type: "refuse",
      message: "Proactive assistance is off. Your owner can request a watch or follow-up directly.",
    };
  if (tool === "reply" && savedWork) {
    // A conversation watch can answer the report in its original thread.
    const to = reply?.to;
    const watched = turn.watch && to?.conversationId === turn.watch.conversationId;
    if (watched && to.threadId && turn.sourceThreads?.includes(to.threadId)) {
      // Naming the saved report destination explicitly must use the same approval policy.
      if (
        turn.destination?.conversationId === to.conversationId &&
        turn.destination?.threadId === to.threadId
      )
        return { type: "report" };
      return { type: "execute" };
    }
    if (redirected)
      return { type: "refuse", message: "Reports must use the saved destination and thread." };
    if (turn.sessionKind === "subscription" && turn.privateDestination && turn.needsReportApproval)
      return { type: "execute" };
    return { type: "report" };
  }
  if (tool === "reply" && redirected && turn.kind === "unattended")
    return { type: "refuse", message: "Reply in the current conversation and thread." };
  return { type: "execute" };
}
