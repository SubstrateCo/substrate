import type { TurnContext, WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";
import type { ServerToolName } from "@substrate/contracts/agent-tools/tools";

import type { DatabaseExecutor } from "../../core/executor";
import * as execution from "../../features/mcp/execution/execution";
import type { AgentCaller } from "../../features/mcp/execution/turn";
import type { FileContentReader } from "../../features/mcp/files";

/** Non-file fixtures must fail if a tool unexpectedly reaches object storage. */
export const unexpectedFileReader: FileContentReader = {
  bytes: async () => {
    throw new Error("This test must provide its file storage.");
  },
  preview: async () => {
    throw new Error("This test must provide its image previews.");
  },
};

export function executeAgentTool<K extends ServerToolName>(
  db: DatabaseExecutor,
  caller: AgentCaller,
  tool: K,
  input: WorkspaceApiRequest["input"],
  turn: TurnContext,
  reader: FileContentReader = unexpectedFileReader,
) {
  return execution.executeAgentTool(db, caller, tool, input, turn, reader);
}

export function executeUserAgentTool<K extends ServerToolName>(
  db: DatabaseExecutor,
  owner: Extract<AgentCaller, { userAgentId: string }>,
  tool: K,
  input: WorkspaceApiRequest["input"],
  turn: TurnContext,
  reader: FileContentReader = unexpectedFileReader,
  readOnly?: DatabaseExecutor,
) {
  return execution.executeUserAgentTool(db, owner, tool, input, turn, reader, readOnly);
}
