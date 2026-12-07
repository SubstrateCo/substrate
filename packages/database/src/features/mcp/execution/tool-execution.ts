import type { TurnContext, WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";
import {
  mcpTools,
  toolApps,
  type McpInput,
  type McpOutput,
  type ServerToolName,
} from "@substrate/contracts/agent-tools/tools";
import { isOptionalApp } from "@substrate/contracts/apps";
import type { JsonValue } from "@substrate/contracts/json";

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
import { proposalInput } from "../../agent-work/requests/proposals";
import { agentRequests } from "../../agent-work/requests/requests.schema";
import { loadConversation, requireMessage } from "../../messaging/access";
import { messageChangeHints } from "../../realtime/routing";
import { mcpCrmTools } from "../crm/crm";
import type { FileContentReader } from "../files";
import { serverToolHandlers } from "../handlers";
import { proposeToolCall } from "./proposals";
import { requireReplayTargets } from "./targets";
import { decideToolCall } from "./tool-policy";
import { requireTurnPlaces, resolveAgentCall, type AgentCall, type AgentCaller } from "./turn";
import { and, eq, sql } from "drizzle-orm";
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
export async function claimToolCall(
  tx: DatabaseExecutor,
  key: RequestKey,
  input: Parameters<typeof requestFingerprint>[0],
) {
  const row = await claimRequest(tx, key, requestFingerprint(input));
  if (!row) return undefined;
  if (row.result === null) throw new ConflictError("The request did not finish. Try again.");
  return { result: row.result };
}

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

export async function executeAgentToolInTransaction<K extends ServerToolName>(
  tx: DatabaseExecutor,
  caller: AgentCaller | AgentCall,
  tool: K,
  input: McpInput<K>,
  turn: TurnContext,
  reader?: FileContentReader,
): Promise<Extract<AgentToolExecution, { tool: K }> | PendingToolCall> {
  const definition = mcpTools[tool];
  const call =
    "live" in caller
      ? caller
      : await resolveAgentCall(tx, caller, turn, { apps: usesOptionalApps(tool) });
  const { context: workspace, actor: agent, userName, identity } = call;
  // A follow-up task also needs the CRM app, also when a replay returns its stored result.
  const followUp =
    tool === "create_task" && !!mcpTools.create_task.input.parse(input).sourceRecordId;
  const apps = [...toolApps(tool).filter(isOptionalApp), ...(followUp ? (["crm"] as const) : [])];
  if (call.enabledApps) {
    const enabled = call.enabledApps;
    if (apps.some((app) => !enabled.includes(app))) throw new AppDisabledError();
  } else await requireAppsEnabled(workspace, apps);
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
  const decision = decideToolCall(live, tool);
  if (decision.type === "refuse") throw new ValidationError(decision.message);
  if (live.sessionKind === "memory" || !definition.readOnly) {
    await requireTurnPlaces(tx, identity, live);
  }
  const { userAgentId } = live;
  const handlers = serverToolHandlers(
    ctx,
    identity,
    { ...agent, userName },
    { kind: "turn", turn: live },
    reader,
  );
  const existing = key ? await claimToolCall(tx, key, input) : undefined;
  const stored = existing && pendingReceipt.safeParse(existing.result);
  if (stored?.success) return { tool, pending: { requestId: stored.data.approvalPending } };
  if (!existing && decision.type === "propose") {
    const proposalId = await proposeToolCall(
      ctx,
      identity,
      { entityId: agent.entityId, userAgentId },
      live,
      { tool, input: proposalInput(input) },
    );
    if (key) await saveRequestResult(tx, key, { approvalPending: proposalId });
    return { tool, pending: { requestId: proposalId } };
  }
  // SAFETY: the handler for `tool` takes McpInput<K>.
  const handler = handlers[tool] as (input: McpInput<K>) => Promise<object>;
  // SAFETY: `definition` is the registry entry for `tool`, so its schema produces McpOutput<K>.
  const result = definition.output.parse(
    existing ? existing.result : JSON.parse(JSON.stringify(await handler(input))),
  ) as McpOutput<K>;
  if (existing)
    await requireToolReplay(tx, ctx, identity, actor.id, {
      tool,
      input,
      stored: existing.result,
      result,
    });
  else if (key) await saveRequestResult(tx, key, json.parse(JSON.parse(JSON.stringify(result))));
  // SAFETY: input and output were parsed with the registry entry for the same tool.
  return { tool, input, output: result } as Extract<AgentToolExecution, { tool: K }>;
}

/**
 * Checks that the caller may still see what a replayed call named before it returns the stored
 * result, and replays the hints of a replayed reply. `stored` is the ledger's raw result; `result`
 * is the same result parsed with the tool's output schema.
 */
export async function requireToolReplay(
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
  await requireReplayTargets(ctx, identity, tool, input, call.stored);
  // Checks that the targets metadata cannot state: settings, messages and uploads.
  if (tool === "update_crm_settings") await mcpCrmTools(ctx, identity).requireSettingsAdmin();
  if (tool === "reply")
    await requireMessage(tx, identity, mcpTools.reply.output.parse(result).messageId);
  if (tool === "create_channel")
    await loadConversation(
      tx,
      identity,
      mcpTools.create_channel.output.parse(result).conversationId,
    );
  if (tool === "upload_file") {
    const uploaded = mcpTools.upload_file.output.parse(result);
    const [file] = await tx
      .select({ id: storedFiles.id })
      .from(storedFiles)
      .where(
        and(
          eq(storedFiles.id, uploaded.file.fileId),
          eq(storedFiles.organizationId, identity.organizationId),
          eq(storedFiles.uploadedByActorEntityId, actorEntityId),
        ),
      );
    if (!file) throw new AccessDeniedError();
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
}
