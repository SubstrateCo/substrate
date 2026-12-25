import {
  mcpTools,
  toolCallPolicy,
  type McpInput,
  type ServerToolName,
  type ToolDefinition,
} from "@substrate/contracts/agent-tools/tools";

import type { ServerTurn } from "./turn";

const handoffIsQuiet =
  "A handoff turn saves its notes with save_handoff. It does not publish or change records.";

function writeGate(
  turn: Pick<ServerTurn, "handoff" | "kind"> & Partial<Pick<ServerTurn, "sessionKind">>,
) {
  if (turn.sessionKind === "memory")
    return "Memory reviews cannot call server tools. Use update_memory only.";
  if (turn.handoff) return handoffIsQuiet;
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
  | "review"
  | "addressed"
> &
  Partial<Pick<ServerTurn, "userAgentId">>;

const reviewOnly = {
  type: "refuse",
  message: "A review can only maintain subscriptions and send a private digest.",
} as const;

export function canReportAtLimit(turn: ServerTurn) {
  return (
    turn.kind === "interactive" &&
    (turn.sessionKind === "thread" || turn.sessionKind === "dm") &&
    !!turn.origin?.threadId &&
    !turn.handoff
  );
}

export function isPlainReply(reply: McpInput<"reply">) {
  return (
    !reply.to &&
    !reply.topLevel &&
    !reply.ask &&
    !reply.attachments?.length &&
    !reply.body.includes("@[")
  );
}

export type ToolDecision =
  | { type: "execute" }
  | { type: "propose" }
  | { type: "refuse"; message: string };

/** Resolve mode and approval before executing or replaying a call. */
export function decideToolCall(
  turn: PolicyTurn,
  tool: ServerToolName,
  reply?: Pick<McpInput<"reply">, "to" | "topLevel">,
  ownerInstruction = false,
  targetAgentId?: string,
): ToolDecision {
  const redirected = reply?.to;
  const definition: ToolDefinition = mcpTools[tool];
  if (turn.sessionKind === "memory" || !definition.readOnly) {
    const blocked = writeGate(turn);
    if (blocked) return { type: "refuse", message: blocked };
  }
  if (turn.review) {
    if (tool === "reply")
      return turn.privateDestination && !redirected ? { type: "execute" } : reviewOnly;
    const maintenanceRead = tool === "list_subscriptions" || tool === "upload_file";
    const maintainWatch =
      subscriptionEdits.has(tool) &&
      (tool !== "subscribe" || turn.review === "setup" || turn.proactiveEnabled !== false);
    if (maintenanceRead || maintainWatch || (turn.review === "setup" && definition.readOnly))
      return { type: "execute" };
    return reviewOnly;
  }
  if (toolCallPolicy(tool, "agent") === "approval") return { type: "propose" };
  // Preserve interactive self-evolution while requiring owner approval for unattended or cross-agent edits.
  if (tool === "update_agent") {
    const selfEdit = targetAgentId !== undefined && targetAgentId === turn.userAgentId;
    if (turn.kind !== "interactive" || !selfEdit) return { type: "propose" };
  }
  const savedWork = turn.sessionKind === "routine" || turn.sessionKind === "subscription";
  const requested = savedWork || turn.sessionKind === "task" || turn.addressed || ownerInstruction;
  if (!requested && turn.proactiveEnabled === false && (tool === "subscribe" || tool === "wake_me"))
    return {
      type: "refuse",
      message: "Proactive assistance is off. Your owner can request a watch or follow-up directly.",
    };
  return { type: "execute" };
}
