import {
  mcpTools,
  toolCallPolicy,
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

function approvalNeeded(tool: ServerToolName) {
  return toolCallPolicy(tool, "agent") === "approval";
}

export type ToolDecision =
  | { type: "execute" }
  | { type: "report" }
  | { type: "propose" }
  | { type: "refuse"; message: string };

/** Resolve mode and approval before executing or replaying a call. */
export function decideToolCall(
  turn: Pick<ServerTurn, "handoff" | "kind" | "sessionKind" | "autonomy" | "privateDestination">,
  tool: ServerToolName,
  redirected = false,
): ToolDecision {
  if (turn.sessionKind === "memory" || !mcpTools[tool].readOnly) {
    const blocked = writeGate(turn, tool);
    if (blocked) return { type: "refuse", message: blocked };
  }
  const automation = turn.sessionKind === "routine" || turn.sessionKind === "subscription";
  if (automation && tool === "reply") {
    if (redirected)
      return { type: "refuse", message: "Reports must use the saved destination and thread." };
    if (turn.sessionKind === "subscription" && turn.privateDestination) return { type: "execute" };
    return { type: "report" };
  }
  if (
    (automation || turn.sessionKind === "task") &&
    turn.kind === "unattended" &&
    turn.autonomy !== "act"
  ) {
    const definition: ToolDefinition = mcpTools[tool];
    if (definition.readOnly && turn.autonomy === "suggest" && turn.sessionKind !== "routine")
      return {
        type: "refuse",
        message: "Suggest uses only the supplied evidence. Ask your owner before investigating.",
      };
    if (!definition.readOnly && !definition.ownWork) {
      if (tool === "reply" && turn.privateDestination && !redirected) return { type: "execute" };
      if (tool === "upload_file" || tool === "reply")
        return {
          type: "refuse",
          message:
            "Shared publication requires an owner instruction. Prepare a private suggestion instead.",
        };
      return { type: "propose" };
    }
  }
  return approvalNeeded(tool) ? { type: "propose" } : { type: "execute" };
}
