import type { TurnContext, WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";
import type { ServerToolName } from "@substrate/contracts/agent-tools/tools";

import { commit, type Committed } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import { ValidationError } from "../../../errors";
import type { FileContentReader } from "../files";
import {
  executeAgentToolInTransaction,
  parseAgentToolInput,
  usesOptionalApps,
} from "./tool-execution";
import { decideToolCall } from "./tool-policy";
import { requireTurnPlaces, resolveAgentCall, type AgentCaller } from "./turn";

/** The owner of an agent, calling for it from a desktop. */
type AgentOwner = Extract<AgentCaller, { userAgentId: string }>;

/** Authorize before object storage I/O. Execution rechecks the lease before publishing metadata. */
export async function authorizeAgentFileUpload(
  db: DatabaseExecutor,
  owner: AgentOwner,
  turn: TurnContext,
) {
  await db.transaction(async (tx) => {
    const call = await resolveAgentCall(tx, owner, turn);
    const live = call.live();
    const rule = decideToolCall(live, "upload_file");
    if (rule.type === "refuse") throw new ValidationError(rule.message);
    await requireTurnPlaces(tx, call.identity, live);
  });
}

export async function executeAgentTool<K extends ServerToolName>(
  db: DatabaseExecutor,
  caller: AgentCaller,
  tool: K,
  raw: WorkspaceApiRequest["input"],
  turn: TurnContext,
  reader: FileContentReader,
) {
  const input = parseAgentToolInput(tool, raw);
  return commit(db, (tx) => executeAgentToolInTransaction(tx, caller, tool, input, turn, reader));
}

/**
 * Tools whose handlers were audited to only read: no ledger row, no hint, no lazy creation. They
 * run without BEGIN and COMMIT on a read-only connection, where a write fails instead of running
 * outside a transaction. Add a tool only after auditing its handler.
 */
const autocommitTools: ReadonlySet<ServerToolName> = new Set(["get_me", "list_projects"]);

/**
 * Runs a call for the owner's agent, as the agent's actor in this organization. The agent and its
 * turn resolve before the input is parsed: a caller that may not act learns nothing about input.
 * `readOnly` is a database whose connections are read-only; an audited tool runs on it without a
 * transaction, every other tool in one transaction on `db`.
 */
export async function executeUserAgentTool<K extends ServerToolName>(
  db: DatabaseExecutor,
  owner: AgentOwner,
  tool: K,
  raw: WorkspaceApiRequest["input"],
  turn: TurnContext,
  reader: FileContentReader,
  readOnly?: DatabaseExecutor,
) {
  if (readOnly && autocommitTools.has(tool)) {
    // Each statement sees its own snapshot under READ COMMITTED, as it would inside BEGIN.
    const call = await resolveAgentCall(readOnly, owner, turn, { apps: usesOptionalApps(tool) });
    const input = parseAgentToolInput(tool, raw);
    // Even read tools spend the shared allowance on background turns.
    if (call.live().kind === "unattended")
      return commit(db, (tx) =>
        executeAgentToolInTransaction(tx, owner, tool, input, turn, reader),
      );
    const result = await executeAgentToolInTransaction(readOnly, call, tool, input, turn, reader);
    const hints: Committed<typeof result>["hints"] = [];
    return { result, hints };
  }
  return commit(db, async (tx) => {
    const call = await resolveAgentCall(tx, owner, turn, { apps: usesOptionalApps(tool) });
    return executeAgentToolInTransaction(
      tx,
      call,
      tool,
      parseAgentToolInput(tool, raw),
      turn,
      reader,
    );
  });
}
