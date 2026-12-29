import type { TurnContext, WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";
import type { ServerToolName } from "@substrate/contracts/agent-tools/tools";

import { commit } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import { idempotentRequests } from "../../../core/requests/schema";
import type { SessionIdentity } from "../../../core/session/identity";
import { AccessDeniedError, ValidationError } from "../../../errors";
import { runWorkflow, failWork, step } from "../../agent-work/workflow";
import type { ToolServices } from "../handlers";
import {
  executeAgentToolInTransaction,
  parseAgentToolInput,
  usesOptionalApps,
} from "./tool-execution";
import { decideToolCall } from "./tool-policy";
import { requireTurnPlaces, resolveAgentCallEffect, type AgentCaller } from "./turn";
import { and, eq } from "drizzle-orm";
import { Effect } from "effect";

/** The owner of an agent, calling for it from a desktop. */
type AgentOwner = Extract<AgentCaller, { userAgentId: string }>;

/** Authorize before object storage I/O. Execution rechecks the lease before publishing metadata. */
export async function authorizeAgentFileUpload(
  db: DatabaseExecutor,
  owner: AgentOwner,
  turn: TurnContext,
  requestId?: string,
) {
  return db.transaction((tx) =>
    runWorkflow(
      Effect.gen(function* () {
        const call = yield* resolveAgentCallEffect(tx, owner, turn);
        const live = call.live();
        const rule = decideToolCall(live, "upload_file");
        if (rule.type === "refuse") return yield* failWork(new ValidationError(rule.message));
        yield* requireTurnPlaces(tx, call.identity, live);
        // This hint only skips object I/O. Execution still checks the fingerprint and file access.
        if (!requestId) return false;
        const [receipt] = yield* step(() =>
          tx
            .select({ id: idempotentRequests.requestId })
            .from(idempotentRequests)
            .where(
              and(
                eq(idempotentRequests.organizationId, owner.organizationId),
                eq(idempotentRequests.actorEntityId, call.actor.entityId),
                eq(idempotentRequests.operation, "upload_file"),
                eq(idempotentRequests.requestId, requestId),
              ),
            ),
        );
        return !!receipt;
      }),
    ),
  );
}

export async function executeAgentTool<K extends ServerToolName>(
  db: DatabaseExecutor,
  caller: AgentCaller,
  tool: K,
  raw: WorkspaceApiRequest["input"],
  turn: TurnContext,
  reader: ToolServices,
) {
  const input = parseAgentToolInput(tool, raw);
  return commit(db, (tx) =>
    runWorkflow(executeAgentToolInTransaction(tx, caller, tool, input, turn, reader)),
  );
}

/** A human session submitting one exact operation, not a desktop host
 * reporting a model call. Never derive the human session from the tool input. */
export async function executeOwnerInstruction<K extends ServerToolName>(
  db: DatabaseExecutor,
  owner: SessionIdentity,
  caller: AgentCaller,
  tool: K,
  raw: WorkspaceApiRequest["input"],
  turn: TurnContext,
  reader: ToolServices,
) {
  if (
    owner.actorEntityId !== undefined ||
    owner.userId !== caller.userId ||
    owner.organizationId !== caller.organizationId
  )
    throw new AccessDeniedError();
  const input = parseAgentToolInput(tool, raw);
  return commit(db, (tx) =>
    runWorkflow(
      executeAgentToolInTransaction(tx, caller, tool, input, turn, reader, { tool, input }),
    ),
  );
}

/**
 * Runs a call for the owner's agent, as the agent's actor in this organization. The agent and its
 * turn resolve before the input is parsed. Even reads reserve a tool call in this transaction.
 */
export async function executeUserAgentTool<K extends ServerToolName>(
  db: DatabaseExecutor,
  owner: AgentOwner,
  tool: K,
  raw: WorkspaceApiRequest["input"],
  turn: TurnContext,
  reader: ToolServices,
) {
  return commit(db, (tx) =>
    runWorkflow(
      Effect.gen(function* () {
        const call = yield* resolveAgentCallEffect(tx, owner, turn, {
          apps: usesOptionalApps(tool),
        });
        return yield* executeAgentToolInTransaction(
          tx,
          call,
          tool,
          parseAgentToolInput(tool, raw),
          turn,
          reader,
        );
      }),
    ),
  );
}
