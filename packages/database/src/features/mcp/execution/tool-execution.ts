import type { TurnContext, WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";
import {
  mcpTools,
  toolApps,
  type McpInput,
  type McpOutput,
  type ServerToolName,
} from "@substrate/contracts/agent-tools/tools";
import { isOptionalApp } from "@substrate/contracts/apps";

import { permissionActorEntityId } from "../../../core/actors/access";
import { requireAppsEnabled } from "../../../core/apps/access";
import { effectsFor } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import {
  claimRequest,
  requestFingerprint,
  saveRequestResult,
  type RequestKey,
} from "../../../core/requests/once";
import { idempotentRequests } from "../../../core/requests/schema";
import { storedFiles } from "../../../core/storage/schema";
import {
  AccessDeniedError,
  AppDisabledError,
  ConflictError,
  ValidationError,
} from "../../../errors";
import { accessRequests } from "../../access-requests/schema";
import { chargeTool } from "../../agent-work/admission/goal-budget";
import { proposalInput } from "../../agent-work/requests/proposals";
import { agentRequests } from "../../agent-work/requests/requests.schema";
import { agentTurns } from "../../agent-work/turns/turns.schema";
import { step, failWork, type WorkFailure } from "../../agent-work/workflow";
import { loadConversation, requireMessage } from "../../messaging/access";
import { messagingMessages } from "../../messaging/schema";
import { messageChangeHints } from "../../realtime/routing";
import { mcpCrmTools } from "../crm/crm";
import type { FileContentReader } from "../files";
import { serverToolHandlers } from "../handlers";
import { proposeToolCallEffect } from "./proposals";
import { requireReplayTargets } from "./targets";
import { decideToolCall } from "./tool-policy";
import {
  requireTurnPlaces,
  resolveAgentCallEffect,
  turnPlace,
  type AgentCall,
  type AgentCaller,
} from "./turn";
import { and, eq, sql } from "drizzle-orm";
import { Effect } from "effect";
import { z } from "zod";

type AgentToolExecution = {
  [K in ServerToolName]: {
    tool: K;
    input: McpInput<K>;
    output: McpOutput<K>;
  };
}[ServerToolName];

export type PendingToolCall = { tool: ServerToolName; pending: { requestId: string } };

/** The stored result of a call that waits for the owner: a retry returns the same proposal. */
const pendingReceipt = z.strictObject({ approvalPending: z.uuid() });

/** A ledger row whose call still waits for its owner. Retention keeps it. */
export const pendingProposalReceipt = sql`EXISTS (SELECT 1 FROM ${agentRequests}
  WHERE ${agentRequests.id} = (${idempotentRequests.result} ->> 'approvalPending')::uuid
    AND ${agentRequests.status} = 'pending')`;
const json = z.json();

function requestIdOf(input: McpInput<ServerToolName>) {
  return "requestId" in input ? input.requestId : undefined;
}

/** The stored result of an earlier call with the same request ID, or undefined for a new call. */
const claimToolCall = Effect.fn("claimToolCall")(function* (
  tx: DatabaseExecutor,
  key: RequestKey,
  input: McpInput<ServerToolName>,
) {
  const row = yield* step(() => claimRequest(tx, key, requestFingerprint(input)));
  if (!row) return undefined;
  if (row.result === null)
    return yield* failWork(new ConflictError("The request did not finish. Try again."));
  return { result: row.result };
});

/** Whether a call of `tool` checks optional apps: then the call's identity read reads them too. */
export function usesOptionalApps(tool: ServerToolName) {
  return tool === "create_task" || toolApps(tool).some(isOptionalApp);
}

export function parseAgentToolInput<K extends ServerToolName>(
  tool: K,
  raw: WorkspaceApiRequest["input"],
) {
  // SAFETY: the registry entry for `tool` produces McpInput<K>.
  return mcpTools[tool].input.parse(raw) as McpInput<K>;
}

export const executeAgentToolInTransaction = Effect.fn("executeAgentToolInTransaction")(function* <
  K extends ServerToolName,
>(
  tx: DatabaseExecutor,
  caller: AgentCaller | AgentCall,
  tool: K,
  input: McpInput<K>,
  turn: TurnContext,
  reader: FileContentReader,
  instruction?: { tool: K; input: McpInput<K> },
): Effect.fn.Return<Extract<AgentToolExecution, { tool: K }> | PendingToolCall, WorkFailure> {
  const definition = mcpTools[tool];
  const call =
    "live" in caller
      ? caller
      : yield* resolveAgentCallEffect(tx, caller, turn, { apps: usesOptionalApps(tool) });
  const { context: workspace, actor: agent, userName, identity } = call;
  // A follow-up task also needs the CRM app, also when a replay returns its stored result.
  const followUp =
    tool === "create_task" && !!mcpTools.create_task.input.parse(input).sourceRecordId;
  const apps = [...toolApps(tool).filter(isOptionalApp), ...(followUp ? (["crm"] as const) : [])];
  if (call.enabledApps) {
    const enabled = call.enabledApps;
    if (apps.some((app) => !enabled.includes(app))) return yield* failWork(new AppDisabledError());
  } else yield* step(() => requireAppsEnabled(workspace, apps));
  const actor = { id: agent.entityId, name: agent.name, type: agent.type };
  const live = call.live();
  const requestId = requestIdOf(input);
  // The tool call owns its request's ledger row; domain writes with the same ID record on it.
  const key = requestId
    ? {
        organizationId: identity.organizationId,
        actorEntityId: actor.id,
        operation: tool,
        requestId,
      }
    : undefined;
  // Records this call creates name the turn that created them.
  const ctx = workspace.forTurn(live.turnId, requestId ? { tool, requestId } : undefined);
  const replyInput = tool === "reply" ? mcpTools.reply.input.parse(input) : undefined;
  const decision = decideToolCall(
    live,
    tool,
    replyInput,
    instruction?.tool === tool && instruction.input === input,
    tool === "subscribe" && "stopOnCompletion" in input && input.stopOnCompletion,
  );
  if (decision.type === "refuse") return yield* failWork(new ValidationError(decision.message));
  if (decision.type !== "execute" && (replyInput?.ask || replyInput?.attachments?.length))
    return yield* failWork(
      new ValidationError("Send only the text report, without a question or attachments."),
    );
  if (live.sessionKind === "memory" || !definition.readOnly) {
    yield* requireTurnPlaces(tx, identity, live);
  }
  const { userAgentId } = live;
  const crm = () => mcpCrmTools(ctx, identity);
  const handlers = serverToolHandlers(
    ctx,
    identity,
    { ...agent, userName },
    { kind: "turn", turn: live },
    reader,
  );
  const existing = key ? yield* claimToolCall(tx, key, input) : undefined;
  const stored = existing && pendingReceipt.safeParse(existing.result);
  if (stored?.success) return { tool, pending: { requestId: stored.data.approvalPending } };
  const proposeReport = decision.type === "report" && live.needsReportApproval;
  const propose = decision.type === "propose" || !!proposeReport;
  if (!existing)
    yield* step(() =>
      chargeTool(
        tx,
        live.sessionId,
        propose,
        decision.type === "report" && !propose,
        live.collaborationRootTurnId !== (live.goalTurnId ?? live.turnId)
          ? live.collaborationRootTurnId
          : undefined,
      ),
    );
  if (!existing && decision.type === "digest") {
    // chargeTool serializes calls on the same goal, including recovery turns.
    const [digest] = yield* step(() =>
      tx
        .select({ id: messagingMessages.id })
        .from(messagingMessages)
        .innerJoin(agentTurns, eq(agentTurns.id, messagingMessages.originTurnId))
        .where(sql`coalesce(${agentTurns.goalTurnId}, ${agentTurns.id}) =
        (select coalesce(goal_turn_id, id) from ${agentTurns} where id=${live.turnId})`)
        .limit(1),
    );
    if (digest) return yield* failWork(new ValidationError("This review already sent its digest."));
  }
  if (!existing && propose) {
    const action = proposalInput(input);
    if (proposeReport && replyInput?.to && replyInput.topLevel)
      return yield* failWork(new ValidationError("Set to.threadId or topLevel, not both."));
    if (replyInput && (!replyInput.to || proposeReport)) {
      const place = proposeReport ? live.destination : turnPlace(live);
      if (!place) return yield* failWork(new ValidationError("Choose a report destination first."));
      const threadId = replyInput.topLevel ? null : place.threadId;
      action.to = threadId
        ? { conversationId: place.conversationId, threadId }
        : { conversationId: place.conversationId };
      action.topLevel = !threadId;
    }
    const proposalId = yield* proposeToolCallEffect(
      ctx,
      identity,
      { entityId: agent.entityId, userAgentId },
      live,
      { tool, input: action },
    );
    if (key) yield* step(() => saveRequestResult(tx, key, { approvalPending: proposalId }));
    return { tool, pending: { requestId: proposalId } };
  }
  // SAFETY: the handler for `tool` takes McpInput<K>.
  const handler = handlers[tool] as (input: McpInput<K>) => Promise<object>;
  // SAFETY: `definition` is the registry entry for `tool`, so its schema produces McpOutput<K>.
  const result = definition.output.parse(
    existing ? existing.result : JSON.parse(JSON.stringify(yield* step(() => handler(input)))),
  ) as McpOutput<K>;
  if (existing) {
    yield* requireReplayTargets(ctx, identity, tool, input, existing.result);
    // Checks that the targets metadata cannot state: settings, messages and uploads.
    if (tool === "update_crm_settings") yield* step(() => crm().requireSettingsAdmin());
    if (tool === "request_access") {
      const receipt = mcpTools.request_access.output.parse(result);
      if (receipt.accessRequestId) {
        const [request] = yield* step(() =>
          tx
            .select({ id: accessRequests.id })
            .from(accessRequests)
            .where(
              and(
                eq(accessRequests.organizationId, ctx.scope.organizationId),
                eq(accessRequests.id, receipt.accessRequestId!),
                eq(accessRequests.requesterActorEntityId, permissionActorEntityId(ctx.scope)),
              ),
            ),
        );
        if (!request) return yield* failWork(new AccessDeniedError());
      } else {
        const requested = mcpTools.request_access.input.parse(input);
        yield* step(() => ctx.requireAccess(requested.recordId, requested.level));
      }
    }
    if (tool === "reply")
      yield* step(() =>
        requireMessage(tx, identity, mcpTools.reply.output.parse(result).messageId),
      );
    if (tool === "create_channel")
      yield* step(() =>
        loadConversation(tx, identity, mcpTools.create_channel.output.parse(result).conversationId),
      );
    if (tool === "upload_file") {
      const uploaded = mcpTools.upload_file.output.parse(result);
      const [file] = yield* step(() =>
        tx
          .select({ id: storedFiles.id })
          .from(storedFiles)
          .where(
            and(
              eq(storedFiles.id, uploaded.file.fileId),
              eq(storedFiles.organizationId, identity.organizationId),
              eq(storedFiles.uploadedByActorEntityId, actor.id),
            ),
          ),
      );
      if (!file) return yield* failWork(new AccessDeniedError());
    }
    if (tool === "reply") {
      // SAFETY: `result` was parsed with the reply tool's output schema.
      const reply = result as McpOutput<"reply">;
      effectsFor(tx).replay(
        messageChangeHints({
          conversationId: reply.conversationId,
          organizationId: identity.organizationId,
          messageId: reply.messageId,
          threadId: reply.threadId,
        }),
      );
    }
  } else if (key)
    yield* step(() => saveRequestResult(tx, key, json.parse(JSON.parse(JSON.stringify(result)))));
  // SAFETY: input and output were parsed with the registry entry for the same tool.
  return { tool, input, output: result } as Extract<AgentToolExecution, { tool: K }>;
});
