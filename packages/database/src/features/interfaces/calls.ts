import {
  isRecordBatch,
  mcpTools,
  toolApps,
  type McpInput,
  type ToolDefinition,
} from "@substrate/contracts/agent-tools/tools";
import { isOptionalApp, type AppId } from "@substrate/contracts/apps";
import { interfaceCall, type InterfaceCall } from "@substrate/contracts/interfaces/calls";

import { enabledApps } from "../../core/apps/access";
import { commit } from "../../core/effects";
import type { DatabaseExecutor } from "../../core/executor";
import { RepositoryContext } from "../../core/repository-context";
import { claimRequest, requestFingerprint, saveRequestResult } from "../../core/requests/once";
import type { SessionIdentity } from "../../core/session/identity";
import { workspaceContext } from "../../core/session/workspace";
import { AppDisabledError, ConflictError } from "../../errors";
import { runWorkflow } from "../agent-work/workflow";
import { requireReplayTargets } from "../mcp/execution/targets";
import type { FileContentReader } from "../mcp/files";
import { serverToolHandlers } from "../mcp/handlers";
import { interfacesRepository } from "./repository";
import { z } from "zod";

/**
 * Runs one `substrate.<tool>` call from an interface script for the signed-in viewer, through the
 * same handlers as agent tool calls. The viewer must be able to open the interface, the tool must
 * be allowed by the shared tool policy, and the tool's own app must be enabled. The call never runs as
 * an agent, so the agent-turn checks (lease, write gate, approvals) do not apply. Native record
 * batches share one request receipt; each domain still checks the viewer's own access.
 */
export async function executeInterfaceCall(
  db: DatabaseExecutor,
  identity: SessionIdentity,
  raw: InterfaceCall,
  reader: FileContentReader,
) {
  const call = interfaceCall.parse(raw);
  const viewer = { userId: identity.userId, organizationId: identity.organizationId };
  return commit(db, async (tx) => {
    const { context: ctx, actor, userName } = await workspaceContext(tx, viewer);
    // One read of the enabled apps serves both checks, in their order.
    const enabled = await enabledApps(ctx);
    const requireApps = (apps: readonly AppId[]) => {
      if (apps.some((app) => !enabled.includes(app))) throw new AppDisabledError();
    };
    requireApps(["interfaces"]);
    await interfacesRepository(ctx).requireVersion(call.interfaceId, call.version);
    requireApps(toolApps(call.tool).filter(isOptionalApp));
    const definition: ToolDefinition = mcpTools[call.tool];
    const input = definition.input.parse(call.input);
    const key = isRecordBatch(call.tool)
      ? {
          organizationId: ctx.scope.organizationId,
          actorEntityId: ctx.scope.actorEntityId,
          operation: `interface:${call.tool}`,
          requestId: z.uuid().parse(input.requestId),
        }
      : undefined;
    if (key) {
      const previous = await claimRequest(
        tx,
        key,
        requestFingerprint({ interfaceId: call.interfaceId, version: call.version, input }),
      );
      if (previous) {
        if (previous.result === null)
          throw new ConflictError("The request did not finish. Try again.");
        await runWorkflow(requireReplayTargets(ctx, viewer, call.tool, input, previous.result));
        return definition.output.parse(previous.result);
      }
    }
    const context = key
      ? RepositoryContext.forExecutor(ctx.db, {
          ...ctx.scope,
          toolCall: { tool: key.operation, requestId: key.requestId },
        })
      : ctx;
    const handlers = serverToolHandlers(
      context,
      viewer,
      { ...actor, userName },
      { kind: "interface" },
      reader,
    );
    // SAFETY: `input` was parsed with the registry entry for `call.tool`, which its handler takes.
    const handler = handlers[call.tool] as (value: McpInput<typeof call.tool>) => Promise<object>;
    const result = definition.output.parse(JSON.parse(JSON.stringify(await handler(input))));
    if (key) await saveRequestResult(tx, key, z.json().parse(result));
    return result;
  });
}
