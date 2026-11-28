import { mcpTools, type ServerToolName } from "@substrate/contracts/agent-tools/tools";
import type { JsonObject } from "@substrate/contracts/harness-runtime";

import { requireRunnableInterface } from "../interfaces/scripts";

/** Checks that need server capabilities, shared by agent and interface tool calls. */
export function validateWorkspaceToolCall(tool: ServerToolName, input: JsonObject) {
  if (tool === "create_interface" || tool === "update_interface")
    requireRunnableInterface(mcpTools[tool].input.parse(input).definition);
}
