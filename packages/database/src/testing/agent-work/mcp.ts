import type { WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";
import type { McpOutput, ServerToolName } from "@substrate/contracts/agent-tools/tools";

import type { FileContentReader } from "../../features/mcp/files";
import type { setupDatabase } from "../database/database";
import { agentWorkFixture } from "./agent-work";
import { committedResult, executeTurnTool } from "./tool-execution";
import { callerOf, dmTurn, type TurnSpec } from "./turns";

type Fixture = ReturnType<typeof setupDatabase>;
type AgentFixture = Awaited<ReturnType<typeof agentWorkFixture>>;

type FullRecord = Extract<McpOutput<"get_records">, { detail: unknown }>;
type RecordDetails = {
  [Type in FullRecord["type"]]: Extract<FullRecord, { type: Type }>["detail"];
};
type AuthoringCallOutput<K extends ServerToolName, Input> = K extends
  | "create_custom_tables"
  | "update_custom_tables"
  | "create_interfaces"
  | "update_interfaces"
  ? Input extends { returning: "ids" } | { records: unknown[] } | { updates: unknown[] }
    ? Extract<McpOutput<K>, { records: unknown[] }>
    : Exclude<McpOutput<K>, { records: unknown[] }>
  : McpOutput<K>;
export type CallOutput<K extends ServerToolName, Input> = K extends "get_records"
  ? Input extends { recordIds: unknown[] }
    ? Extract<McpOutput<K>, { records: unknown[] }>
    : Input extends { projection: "header" }
      ? Exclude<McpOutput<K>, { records: unknown[] } | { detail: unknown }>
      : FullRecord
  : K extends "request_record_access"
    ? Input extends { records: unknown[] }
      ? Extract<McpOutput<K>, { records: unknown[] }>
      : Extract<McpOutput<K>, { status: string }>
    : AuthoringCallOutput<K, Input>;
/** Narrow a generic read while checking that the server resolved the expected record kind. */
export function detail<Type extends keyof RecordDetails>(
  type: Type,
  record: McpOutput<"get_records">,
): RecordDetails[Type] {
  if (!("detail" in record)) throw new Error(`Expected full ${type} detail`);
  if (record.type !== type) throw new Error(`Expected ${type}, received ${record.type}`);
  // SAFETY: the discriminant was checked above; execution parsed this type's detail schema.
  return record.detail as RecordDetails[Type];
}

function withTools(f: Fixture, base: AgentFixture, reader?: FileContentReader) {
  const execute = async <K extends ServerToolName>(
    tool: K,
    input: WorkspaceApiRequest["input"],
    spec: TurnSpec,
  ) => {
    const caller = {
      ...base.agentIdentity,
      installationId: callerOf(spec, base.agent.identity.installationId),
    };
    return (
      await executeTurnTool(f.db, caller, tool, input, await base.turn(spec), spec.kind, reader)
    ).result;
  };
  const call = async <K extends ServerToolName, const Input extends WorkspaceApiRequest["input"]>(
    tool: K,
    input: Input,
    spec: TurnSpec,
  ) => {
    const output = committedResult(tool, await execute(tool, input, spec)).output;
    // SAFETY: execution validated the result; these tools choose their result shape from the input.
    return output as CallOutput<K, Input>;
  };
  const pending = async (
    tool: ServerToolName,
    input: WorkspaceApiRequest["input"],
    spec: TurnSpec,
  ) => {
    const execution = await execute(tool, input, spec);
    if (!("pending" in execution)) throw new Error(`${tool} ran without approval`);
    return execution.pending.requestId;
  };
  return { ...base, call, pending };
}

export async function mcpFixture(f: Fixture, reader?: FileContentReader) {
  return withTools(f, await agentWorkFixture(f), reader);
}

/** An MCP fixture with `call` and `pending` bound to an interactive DM turn with its agent. */
export async function dmToolsFixture(f: Fixture, reader?: FileContentReader) {
  const fixture = await mcpFixture(f, reader);
  const turn = dmTurn(fixture.dm.id);
  const call = <K extends ServerToolName, const Input extends WorkspaceApiRequest["input"]>(
    tool: K,
    input: Input,
  ) => fixture.call(tool, input, turn);
  const pending = (tool: ServerToolName, input: WorkspaceApiRequest["input"]) =>
    fixture.pending(tool, input, turn);
  return { ...fixture, turn, call, pending };
}
