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
  | "autonomy"
  | "privateDestination"
  | "needsReportApproval"
  | "review"
  | "addressed"
  | "resourceId"
  | "watch"
> &
  Partial<Pick<ServerTurn, "origin">>;

const outOfScope = {
  type: "refuse",
  message:
    "This operation is outside the current instruction. Ask your owner for a specific request.",
} as const;

function scopedRead(turn: PolicyTurn, tool: ServerToolName, input?: McpInput<ServerToolName>) {
  if (tool === "get_me") return true;
  if (turn.autonomy === "suggest" || !input) return false;
  if (tool === "get_record" || tool === "list_activity")
    return !!turn.resourceId && "recordId" in input && input.recordId === turn.resourceId;
  const source = turn.sessionKind === "subscription" ? turn.watch : turn.origin;
  if (!source) return false;
  if (tool === "read_thread")
    return !!source.threadId && "messageId" in input && input.messageId === source.threadId;
  if (tool === "read_conversation")
    return (
      !source.threadId &&
      "conversationId" in input &&
      input.conversationId === source.conversationId
    );
  return false;
}

// An assignment permits progress on the assigned task, never a move, reassignment,
// or change to its audience. Watches and approved reports grant no record writes.
function taskProgress(turn: PolicyTurn, input?: McpInput<ServerToolName>) {
  if (turn.autonomy !== "act" || turn.sessionKind !== "task" || !input) return false;
  const { taskId, changes } = mcpTools.update_task.input.parse(input);
  return (
    taskId === turn.resourceId &&
    Object.keys(changes).length === 1 &&
    (changes.status === "in_progress" || changes.status === "in_review")
  );
}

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
  redirected = false,
  input?: McpInput<ServerToolName>,
  instruction?: { tool: ServerToolName; input: McpInput<ServerToolName> },
): ToolDecision {
  const definition: ToolDefinition = mcpTools[tool];
  if (turn.sessionKind === "memory" || !definition.readOnly) {
    const blocked = writeGate(turn, tool);
    if (blocked) return { type: "refuse", message: blocked };
  }
  if (turn.review) {
    if (tool === "reply")
      return turn.privateDestination && !redirected ? { type: "digest" } : outOfScope;
    if (
      tool === "list_subscriptions" ||
      subscriptionEdits.has(tool) ||
      (turn.review === "setup" && definition.readOnly)
    )
      return { type: "execute" };
    return outOfScope;
  }
  if (toolCallPolicy(tool, "agent") === "approval") return { type: "propose" };
  const automation = turn.sessionKind === "routine" || turn.sessionKind === "subscription";
  if (automation && tool === "reply") {
    if (redirected)
      return { type: "refuse", message: "Reports must use the saved destination and thread." };
    if (turn.sessionKind === "subscription" && turn.privateDestination && turn.needsReportApproval)
      return { type: "execute" };
    return { type: "report" };
  }
  // Only the authenticated owner's command passes its own parsed input here.
  // No authority is stored on the turn or inherited by the next call.
  const interactive =
    turn.kind === "interactive" && (turn.sessionKind === "dm" || turn.sessionKind === "thread");
  if (interactive && instruction?.tool === tool && instruction.input === input)
    return { type: "execute" };
  const direct = interactive && turn.addressed;
  const privatePreparation = direct && turn.privateDestination && turn.autonomy !== "suggest";
  if (tool === "reply") {
    if (redirected && !direct) return outOfScope;
    const attachments = input && "attachments" in input && input.attachments?.length;
    if (attachments && !privatePreparation) return outOfScope;
    if (!redirected && (turn.privateDestination || direct)) return { type: "execute" };
    return { type: "propose" };
  }
  if (definition.readOnly) {
    if (privatePreparation) return { type: "execute" };
    return scopedRead(turn, tool, input) ? { type: "execute" } : outOfScope;
  }
  if (definition.ownWork || routineWrites.has(tool)) {
    if (turn.autonomy === "suggest") return outOfScope;
    if (tool === "wake_me" || tool === "cancel_wake") return { type: "execute" };
    return outOfScope;
  }
  // Upload only stages a private file. Publishing or attaching it is a separate operation.
  if (tool === "upload_file" && privatePreparation) return { type: "execute" };
  if (definition.liveTurnOnly) return outOfScope;
  if (tool === "update_task" && taskProgress(turn, input)) return { type: "execute" };
  return { type: "propose" };
}
