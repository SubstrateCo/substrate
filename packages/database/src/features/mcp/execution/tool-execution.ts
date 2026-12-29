import type { TurnContext, WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";
import {
  mcpTools,
  toolApps,
  type McpInput,
  type McpOutput,
  type ServerToolName,
} from "@substrate/contracts/agent-tools/tools";
import { isOptionalApp, requiredAppsForEntityType } from "@substrate/contracts/apps";
import type { JsonValue } from "@substrate/contracts/json";

import { permissionActorEntityId } from "../../../core/actors/access";
import { requireAppsEnabled } from "../../../core/apps/access";
import { effectsFor } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import type { RepositoryContext } from "../../../core/repository-context";
import {
  claimRequest,
  requestFingerprint,
  saveRequestResult,
  type RequestKey,
} from "../../../core/requests/once";
import { idempotentRequests } from "../../../core/requests/schema";
import type { SessionIdentity } from "../../../core/session/identity";
import { storedFiles } from "../../../core/storage/schema";
import {
  AccessDeniedError,
  AppDisabledError,
  ConflictError,
  ValidationError,
} from "../../../errors";
import { accessRequests } from "../../access-requests/schema";
import {
  chargeToolEffect,
  collaborationLimitReachedMessage,
  goalLimitReachedMessage,
} from "../../agent-work/admission/goal-budget";
import { proposalInput } from "../../agent-work/requests/proposals";
import { agentRequests } from "../../agent-work/requests/requests.schema";
import { step, failWork, runWorkflow, type WorkFailure } from "../../agent-work/workflow";
import { loadConversation, requireMessage } from "../../messaging/access";
import {
  planAgentObjectConfiguration,
  readAgentObjectConfiguration,
} from "../../objects/variants/agent-configuration";
import { messageChangeHints } from "../../realtime/routing";
import { editableSubscription } from "../agent-work/agent-work";
import type { ToolServices } from "../handlers";
import { serverToolHandlers } from "../handlers";
import { requireInboxZeroOwnerRequest } from "../inbox-zero";
import { hasExtensionInput, requireScalarFields } from "../record-extensions";
import { planTableConfiguration } from "../tables/configuration";
import { requireConfigurationReplay } from "./configuration-replay";
import { proposeToolCallEffect } from "./proposals";
import { requirePendingRecordAccess, requireReplayTargets } from "./targets";
import { canReportAtLimit, decideToolCall, isPlainReply } from "./tool-policy";
import {
  requireTurnPlaces,
  resolveAgentCallEffect,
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
export const pendingReceipt = z.strictObject({ approvalPending: z.uuid() });

/** A ledger row whose call still waits for its owner. Retention keeps it. */
export const pendingProposalReceipt = sql`EXISTS (SELECT 1 FROM ${agentRequests}
  WHERE ${agentRequests.id} = (${idempotentRequests.result} ->> 'approvalPending')::uuid
    AND ${agentRequests.status} = 'pending')`;
const json = z.json();

export function requestIdOf(input: McpInput<ServerToolName>) {
  return "requestId" in input ? input.requestId : undefined;
}

/** The stored result of an earlier call with the same request ID, or undefined for a new call. */
const claimToolCallEffect = Effect.fn("claimToolCall")(function* (
  tx: DatabaseExecutor,
  key: RequestKey,
  input: Parameters<typeof requestFingerprint>[0],
) {
  const row = yield* step(() => claimRequest(tx, key, requestFingerprint(input)));
  if (!row) return undefined;
  if (row.result === null)
    return yield* failWork(new ConflictError("The request did not finish. Try again."));
  return { result: row.result };
});

export function claimToolCall(...args: Parameters<typeof claimToolCallEffect>) {
  return runWorkflow(claimToolCallEffect(...args));
}

/** Whether a call of `tool` checks optional apps: then the call's identity read reads them too. */
export function usesOptionalApps(tool: ServerToolName) {
  return (
    tool === "read_object_configuration" ||
    tool === "publish_object_configuration" ||
    toolApps(tool).some(isOptionalApp)
  );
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
  reader: ToolServices,
  instruction?: { tool: K; input: McpInput<K> },
): Effect.fn.Return<Extract<AgentToolExecution, { tool: K }> | PendingToolCall, WorkFailure> {
  const definition = mcpTools[tool];
  const call =
    "live" in caller
      ? caller
      : yield* resolveAgentCallEffect(tx, caller, turn, { apps: usesOptionalApps(tool) });
  const { context: workspace, actor: agent, userName, identity } = call;
  const configurationApps =
    tool === "read_object_configuration" || tool === "publish_object_configuration"
      ? requiredAppsForEntityType(
          (tool === "read_object_configuration"
            ? mcpTools.read_object_configuration.input.parse(input)
            : mcpTools.publish_object_configuration.input.parse(input)
          ).objectKey,
        ).filter(isOptionalApp)
      : [];
  const apps = [...toolApps(tool).filter(isOptionalApp), ...configurationApps];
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
  const targetAgentId =
    tool === "update_agent" ? mcpTools.update_agent.input.parse(input).agentId : undefined;
  const decision = decideToolCall(
    live,
    tool,
    replyInput,
    instruction?.tool === tool && instruction.input === input,
    targetAgentId,
  );
  if (decision.type === "refuse") return yield* failWork(new ValidationError(decision.message));
  if (live.sessionKind === "memory" || !definition.readOnly) {
    yield* requireTurnPlaces(tx, identity, live);
  }
  const { userAgentId } = live;
  const existing = key ? yield* claimToolCallEffect(tx, key, input) : undefined;
  if (existing && tool === "configure_inbox_zero")
    yield* step(() => requireInboxZeroOwnerRequest(ctx, identity, live));
  const stored = existing && pendingReceipt.safeParse(existing.result);
  if (stored?.success) {
    yield* step(() => requirePendingRecordAccess(ctx, tool, input));
    if (tool === "update_subscriptions" || tool === "delete_subscriptions") {
      const ids =
        tool === "update_subscriptions"
          ? mcpTools.update_subscriptions.input
              .parse(input)
              .updates.map((update) => update.recordId)
          : mcpTools.delete_subscriptions.input.parse(input).recordIds;
      for (const id of ids) yield* step(() => editableSubscription(ctx, identity, userAgentId, id));
    }
    if (tool === "publish_object_configuration") {
      const configuration = mcpTools.publish_object_configuration.input.parse(input);
      yield* step(() => readAgentObjectConfiguration(ctx, configuration));
    }
    if (tool === "update_custom_tables") {
      const configuration = mcpTools.update_custom_tables.input.parse(input);
      yield* step(() =>
        ctx.requireAccessAll(
          configuration.updates?.map((item) => item.tableId) ?? [configuration.tableId!],
          "owner",
          { type: "table" },
        ),
      );
    }
    return { tool, pending: { requestId: stored.data.approvalPending } };
  }
  // SAFETY: `definition` is the registry entry for `tool`, so its schema produces McpOutput<K>.
  const parseOutput = (value: JsonValue) => definition.output.parse(value) as McpOutput<K>;
  // SAFETY: input and output were parsed with the registry entry for the same tool.
  const completed = (output: McpOutput<K>) =>
    ({ tool, input, output }) as Extract<AgentToolExecution, { tool: K }>;
  if (existing) {
    const result = parseOutput(existing.result);
    yield* requireToolReplayEffect(tx, ctx, identity, actor.id, {
      tool,
      input,
      stored: existing.result,
      result,
    });
    return completed(result);
  }
  let configurationPlan: { destructive: boolean } | undefined;
  if (tool === "publish_object_configuration")
    configurationPlan = yield* step(() =>
      planAgentObjectConfiguration(ctx, mcpTools.publish_object_configuration.input.parse(input)),
    );
  else if (tool === "update_custom_tables")
    configurationPlan = yield* step(() =>
      planTableConfiguration(ctx, mcpTools.update_custom_tables.input.parse(input)),
    );
  const propose = decision.type === "propose" || configurationPlan?.destructive === true;
  const collaborationRootId =
    live.collaborationRootTurnId !== (live.goalTurnId ?? live.turnId)
      ? live.collaborationRootTurnId
      : undefined;
  const canReport = !collaborationRootId && canReportAtLimit(live);
  const finalReply = canReport && !propose && !!replyInput && isPlainReply(replyInput);
  // Fail fast before I/O. The guarded charge arbitrates concurrent calls.
  if (!call.toolBudget || (call.toolBudget === "reply" && !canReport))
    return yield* failWork(new ValidationError(goalLimitReachedMessage));
  if (call.toolBudget === "reply" && !finalReply)
    return yield* failWork(
      new ValidationError(
        `${goalLimitReachedMessage} Stop work. Send one plain reply here with saved changes and unfinished work. Omit to, topLevel, ask, mentions and attachments.`,
      ),
    );
  if (collaborationRootId && !call.collaborationBudgetAvailable)
    return yield* failWork(new ConflictError(collaborationLimitReachedMessage));
  if (propose) {
    const action = proposalInput(input);
    const proposalId = yield* proposeToolCallEffect(
      ctx,
      identity,
      { entityId: agent.entityId, userAgentId },
      live,
      { tool, input: action },
    );
    if (key) yield* step(() => saveRequestResult(tx, key, { approvalPending: proposalId }));
    yield* chargeToolEffect(tx, live.sessionId, true, collaborationRootId);
    return { tool, pending: { requestId: proposalId } };
  }
  const handlers = serverToolHandlers(
    ctx,
    identity,
    { ...agent, userName },
    { kind: "turn", turn: live },
    reader,
  );
  // Charge fresh replies before choosing their thread. The goal write orders replies
  // from this turn, and rolls back with the message if publication fails.
  if (replyInput)
    yield* chargeToolEffect(tx, live.sessionId, false, collaborationRootId, finalReply);
  // SAFETY: the handler for `tool` takes McpInput<K>.
  const handler = handlers[tool] as (input: McpInput<K>) => Promise<object>;
  const result = parseOutput(JSON.parse(JSON.stringify(yield* step(() => handler(input)))));
  if (key)
    yield* step(() => saveRequestResult(tx, key, json.parse(JSON.parse(JSON.stringify(result)))));
  if (!replyInput) yield* chargeToolEffect(tx, live.sessionId, false, collaborationRootId);
  return completed(result);
});

const requireToolReplayEffect = Effect.fn("requireToolReplay")(function* (
  tx: DatabaseExecutor,
  ctx: RepositoryContext,
  identity: SessionIdentity,
  actorEntityId: string,
  call: {
    tool: ServerToolName;
    input: McpInput<ServerToolName>;
    stored: JsonValue;
    result: McpOutput<ServerToolName>;
  },
) {
  const { tool, input, result } = call;
  yield* requireReplayTargets(ctx, identity, tool, input, call.stored);
  // Checks that the targets metadata cannot state.
  if (hasExtensionInput(tool)) {
    // SAFETY: both transports parsed the receipt with this tool's batch output schema.
    const batch = result as McpOutput<typeof tool>;
    yield* step(() => requireScalarFields(ctx, tool, input, batch));
  }
  if (tool === "publish_object_configuration") {
    const configuration = mcpTools.publish_object_configuration.input.parse(input);
    const saved = mcpTools.publish_object_configuration.output.parse(result);
    yield* step(async () => {
      const current = await readAgentObjectConfiguration(ctx, configuration);
      if (configuration.objectKey === "task") {
        if (!("fields" in saved.configuration) || !("fields" in current))
          throw new AccessDeniedError();
        requireConfigurationReplay(saved.configuration, current);
      }
    });
  }
  if (tool === "request_record_access") {
    const saved = mcpTools.request_record_access.output.parse(result);
    const requested = mcpTools.request_record_access.input.parse(input);
    const entries = "records" in saved ? saved.records : [saved];
    const requests = requested.records ?? [
      {
        recordId: requested.recordId!,
        level: requested.level ?? "view",
      },
    ];
    if (entries.length !== requests.length) return yield* failWork(new AccessDeniedError());
    for (const [index, entry] of entries.entries()) {
      const original = requests[index]!;
      if ("recordId" in entry && entry.recordId !== original.recordId)
        return yield* failWork(new AccessDeniedError());
      if (entry.accessRequestId) {
        const [request] = yield* step(() =>
          tx
            .select({ id: accessRequests.id })
            .from(accessRequests)
            .where(
              and(
                eq(accessRequests.organizationId, ctx.scope.organizationId),
                eq(accessRequests.id, entry.accessRequestId!),
                eq(accessRequests.requesterActorEntityId, permissionActorEntityId(ctx.scope)),
              ),
            ),
        );
        if (!request) return yield* failWork(new AccessDeniedError());
      } else {
        yield* step(() => ctx.requireAccess(original.recordId, original.level));
      }
    }
  }
  if (tool === "reply")
    yield* step(() => requireMessage(tx, identity, mcpTools.reply.output.parse(result).messageId));
  if (tool === "create_channels") {
    const created = mcpTools.create_channels.output.parse(result);
    for (const channel of "records" in created ? created.records : [created])
      yield* step(() => loadConversation(tx, identity, channel.conversationId));
  }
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
            eq(storedFiles.uploadedByActorEntityId, actorEntityId),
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
});

export function requireToolReplay(...args: Parameters<typeof requireToolReplayEffect>) {
  return runWorkflow(requireToolReplayEffect(...args));
}
