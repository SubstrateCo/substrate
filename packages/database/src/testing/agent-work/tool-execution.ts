import type { TurnContext, WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";
import type { McpOutput, ServerToolName } from "@substrate/contracts/agent-tools/tools";
import type { TurnKind } from "@substrate/contracts/harness-runtime";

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
) {
  return execution.executeUserAgentTool(db, owner, tool, input, turn, reader);
}

/** Dispatches an interactive turn as an owner instruction and an unattended turn as an agent tool. */
export function executeTurnTool<K extends ServerToolName>(
  db: DatabaseExecutor,
  caller: AgentCaller,
  tool: K,
  input: WorkspaceApiRequest["input"],
  turn: TurnContext,
  kind: TurnKind,
  reader: FileContentReader = unexpectedFileReader,
) {
  if (kind === "interactive")
    return execution.executeOwnerInstruction(
      db,
      { userId: caller.userId, organizationId: caller.organizationId },
      caller,
      tool,
      input,
      turn,
      reader,
    );
  return execution.executeAgentTool(db, caller, tool, input, turn, reader);
}

type TurnToolResult = Awaited<ReturnType<typeof executeTurnTool>>["result"];

/** Asserts that a tool execution committed rather than pausing for approval, and narrows its output. */
export function committedResult<K extends ServerToolName>(tool: K, result: TurnToolResult) {
  if ("pending" in result) throw new Error(`${tool} waits for approval`);
  // SAFETY: execution parses its payload with the output schema registered for K.
  return { ...result, output: result.output as McpOutput<K> };
}

type Batch = { records: unknown[] };
type ReadResult = McpOutput<"get_records">;
type ReadOutput<Input> = Input extends { recordIds: unknown[] }
  ? Extract<ReadResult, Batch>
  : Input extends { projection: "header" }
    ? Exclude<ReadResult, Batch | { detail: unknown }>
    : Extract<ReadResult, { detail: unknown }>;
type AuthoringTool =
  | "create_custom_tables"
  | "update_custom_tables"
  | "create_interfaces"
  | "update_interfaces";
type CallOutput<K extends ServerToolName, Input> = K extends "get_records"
  ? ReadOutput<Input>
  : K extends AuthoringTool
    ? Input extends { returning: "ids" } | Batch | { updates: unknown[] }
      ? Extract<McpOutput<K>, Batch>
      : Exclude<McpOutput<K>, Batch>
    : McpOutput<K>;

/** Give each fixture transport the same input-dependent result types. */
export function toolCall<Args extends unknown[]>(
  execute: (
    tool: ServerToolName,
    input: WorkspaceApiRequest["input"],
    ...args: Args
  ) => Promise<McpOutput<ServerToolName>>,
) {
  // SAFETY: each transport returns the parsed output for this tool and input.
  return execute as <K extends ServerToolName, const Input extends WorkspaceApiRequest["input"]>(
    tool: K,
    input: Input,
    ...args: Args
  ) => Promise<CallOutput<K, Input>>;
}
