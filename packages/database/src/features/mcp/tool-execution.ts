import type { TurnContext, WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";
import {
  mcpTools,
  toolApps,
  type McpInput,
  type McpOutput,
  type ServerToolName,
} from "@substrate/contracts/agent-tools/tools";
import { isOptionalApp } from "@substrate/contracts/apps";

import { requireAppsEnabled } from "../../core/apps/access";
import { effectsFor } from "../../core/effects";
import type { DatabaseExecutor } from "../../core/executor";
import {
  claimRequest,
  requestFingerprint,
  saveRequestResult,
  type RequestKey,
} from "../../core/requests/once";
import type { SessionIdentity } from "../../core/session/identity";
import { workspaceContext } from "../../core/session/workspace";
import { storedFiles } from "../../core/storage/schema";
import { AccessDeniedError, ConflictError, ValidationError } from "../../errors";
import { requireHelper } from "../agent-work/helpers";
import { proposalInput } from "../agent-work/requests/proposals";
import { requireMessage } from "../messaging/access";
import { messageChangeHints } from "../realtime/routing";
import { mcpContactTools } from "./contacts";
import { mcpCrmTools } from "./crm";
import type { FileContentReader } from "./files";
import { serverToolHandlers } from "./handlers";
import { proposeToolCall } from "./proposals";
import { requireReplayTargets } from "./targets";
import { mcpTaskQueries } from "./tasks";
import { requireLiveTurn, requireTurnPlaces } from "./turn";
import { approvalNeeded, writeGate } from "./write-gate";
import { and, eq } from "drizzle-orm";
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
const json = z.json();

function requestIdOf(input: McpInput<ServerToolName>) {
  return "requestId" in input ? input.requestId : undefined;
}

/** The stored result of an earlier call with the same request ID, or undefined for a new call. */
async function claimToolCall(
  tx: DatabaseExecutor,
  key: RequestKey,
  input: McpInput<ServerToolName>,
  turn: TurnContext,
) {
  const row = await claimRequest(tx, key, requestFingerprint(input), turn);
  if (!row) return undefined;
  if (row.result === null) throw new ConflictError("The request did not finish. Try again.");
  return { result: row.result };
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
  identity: SessionIdentity & { actorEntityId: string; installationId?: string },
  tool: K,
  input: McpInput<K>,
  turn: TurnContext,
  reader?: FileContentReader,
): Promise<Extract<AgentToolExecution, { tool: K }> | PendingToolCall> {
  const definition = mcpTools[tool];
  const { context: workspace, actor: agent, userName } = await workspaceContext(tx, identity);
  await requireAppsEnabled(workspace, toolApps(tool).filter(isOptionalApp));
  const actor = { id: agent.entityId, name: agent.name, type: agent.type };
  const live = await requireLiveTurn(tx, identity, turn, identity.installationId);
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
  if (!definition.readOnly) {
    const blocked = writeGate(live, tool);
    if (blocked) throw new ValidationError(blocked);
    await requireTurnPlaces(tx, identity, live);
  }
  const { userAgentId } = live;
  const queries = mcpTaskQueries(ctx, identity);
  const crm = () => mcpCrmTools(ctx, identity);
  const contacts = () => mcpContactTools(ctx, identity);
  const handlers = serverToolHandlers(
    ctx,
    identity,
    { ...agent, userName },
    { kind: "turn", turn: live },
    reader,
  );
  const existing = key ? await claimToolCall(tx, key, input, turn) : undefined;
  const stored = existing && pendingReceipt.safeParse(existing.result);
  if (stored?.success) return { tool, pending: { requestId: stored.data.approvalPending } };
  if (!existing && approvalNeeded(tool)) {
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
  let result = definition.output.parse(
    existing ? existing.result : JSON.parse(JSON.stringify(await handler(input))),
  ) as McpOutput<K>;
  if (existing) {
    await requireReplayTargets(ctx, identity, tool, input, existing.result);
    // Checks that the targets metadata cannot state: settings, helpers, messages and uploads.
    if (tool === "update_crm_settings") await crm().requireSettingsAdmin();
    if (tool === "start_helper")
      await requireHelper(tx, live.sessionId, mcpTools.start_helper.output.parse(result).helperId);
    if (tool === "reply")
      await requireMessage(tx, identity, mcpTools.reply.output.parse(result).messageId);
    if (tool === "upload_file") {
      const uploaded = mcpTools.upload_file.output.parse(result);
      const [file] = await tx
        .select({ id: storedFiles.id })
        .from(storedFiles)
        .where(
          and(
            eq(storedFiles.id, uploaded.file.fileId),
            eq(storedFiles.organizationId, identity.organizationId),
            eq(storedFiles.uploadedByActorEntityId, actor.id),
          ),
        );
      if (!file) throw new AccessDeniedError();
    }
    // These outputs show the record as it is now, not as it was created.
    if (tool === "create_crm_from_message") {
      const previous = mcpTools.create_crm_from_message.output.parse(result);
      const current = await crm().fromMessageView(previous);
      // SAFETY: rebuild the current public projection, then cross the same output boundary.
      result = definition.output.parse(JSON.parse(JSON.stringify(current))) as McpOutput<K>;
    }
    if (tool === "create_contact_from_message") {
      const previous = mcpTools.create_contact_from_message.output.parse(result);
      const record = await contacts().get({ entityId: previous.entityId });
      // SAFETY: the current contact crosses the same tool-specific output schema as a new result.
      result = definition.output.parse(
        JSON.parse(JSON.stringify({ entityId: previous.entityId, record: record.record })),
      ) as McpOutput<K>;
    }
    if (tool === "create_crm_follow_up") {
      const previous = mcpTools.create_crm_follow_up.output.parse(result);
      // SAFETY: the refreshed task crosses the same tool-specific output schema as a new result.
      result = definition.output.parse(await queries.getTask(previous.id)) as McpOutput<K>;
    }
    if (tool === "reply") {
      // SAFETY: `result` was parsed with the reply tool's output schema.
      const reply = result as McpOutput<"reply">;
      effectsFor(tx).replay(
        messageChangeHints(
          {
            conversationId: reply.conversationId,
            organizationId: identity.organizationId,
            messageId: reply.messageId,
            threadId: reply.threadId,
          },
          { joined: false },
        ),
      );
    }
  } else if (key) await saveRequestResult(tx, key, json.parse(JSON.parse(JSON.stringify(result))));
  // SAFETY: input and output were parsed with the registry entry for the same tool.
  return { tool, input, output: result } as Extract<AgentToolExecution, { tool: K }>;
}
