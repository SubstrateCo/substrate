import type { WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";
import {
  externalDeniedTools,
  mcpTools,
  toolApps,
  toolCallPolicy,
  type McpInput,
  type McpOutput,
  type ServerToolName,
  type ToolDefinition,
} from "@substrate/contracts/agent-tools/tools";
import { requiredAppsForEntityType, type AppId } from "@substrate/contracts/apps";
import {
  approvalPendingMessage,
  approvalPendingResult,
} from "@substrate/contracts/external-assistants";
import {
  externalStaticTools,
  externalToolsFor,
  type ExternalToolInput,
  type ExternalToolName,
  type ExternalToolOutput,
} from "@substrate/contracts/external-assistants/tools";
import type { JsonValue } from "@substrate/contracts/json";

import { enabledApps } from "../../../core/apps/access";
import { requireBillingAccess } from "../../../core/billing/access";
import { commit, effectsFor, type Committed } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import { RepositoryContext } from "../../../core/repository-context";
import { saveRequestResult, type RequestKey } from "../../../core/requests/once";
import type { SessionIdentity } from "../../../core/session/identity";
import { workspaceContext } from "../../../core/session/workspace";
import { AppDisabledError, ValidationError } from "../../../errors";
import { proposalInput } from "../../agent-work/requests/proposals";
import { subscriptionTools } from "../../mcp/agent-work/agent-work";
import { requirePendingRecordAccess } from "../../mcp/execution/targets";
import {
  claimToolCall,
  parseAgentToolInput,
  pendingReceipt,
  requestIdOf,
  requireToolReplay,
} from "../../mcp/execution/tool-execution";
import type { FileContentReader } from "../../mcp/files";
import { serverToolHandlers } from "../../mcp/handlers";
import { planTableConfiguration } from "../../mcp/tables/configuration";
import { requireMessage } from "../../messaging/access";
import {
  planAgentObjectConfiguration,
  readAgentObjectConfiguration,
} from "../../objects/variants/agent-configuration";
import { messageChangeHints } from "../../realtime/routing";
import { externalFileTools, requireOwnUpload, type ExternalFileStorage } from "../files/files";
import type { ExternalAssistantIdentity } from "../identity/repository";
import { externalInboxTools } from "../inbox/tools";
import { proposeExternalCall } from "../requests/requests";
import { overview, pollingOnly, skill, type ReceivingTools } from "./direct";
import { z } from "zod";

/** A tool call's arguments, as the transport parsed them: a JSON object. */
export type ExternalToolArguments = WorkspaceApiRequest["input"];

const jsonObject = z.record(z.string(), z.json());
const unavailableContent = async () => {
  throw new ValidationError("File content is unavailable. Try again when storage is connected.");
};
/** A tool's result, parsed with the tool's output schema, as JSON. */
export type ExternalToolResult = z.output<typeof jsonObject>;

export interface ExternalToolOptions {
  /** The server's public base URL, for the assistant's MCP URL in get_overview. */
  serverUrl: string;
  /** Reads stored file content for the read tools. */
  reader?: FileContentReader;
  /** Signal URLs. Without it, the assistant polls get_inbox. */
  receiving?: ReceivingTools;
  /** Object storage for the file tools. Without it, they refuse. */
  files?: ExternalFileStorage;
  /**
   * Checks of a server tool's input that need server capabilities. Runs after the app check, so
   * an assistant without the tool's app learns that first.
   */
}

type DirectHandlers = {
  [K in ExternalToolName]: (input: ExternalToolInput<K>) => Promise<ExternalToolOutput<K>>;
};

/** One call, resolved: the transaction, the assistant's workspace and its apps, read on demand. */
interface ExternalRun {
  tx: DatabaseExecutor;
  context: RepositoryContext;
  identity: Required<SessionIdentity>;
  assistant: ExternalAssistantIdentity;
  /** The assistant's actor, with its owner's name. */
  agent: { entityId: string; name: string; type: "human" | "agent"; userName: string };
  enabledApps: () => Promise<AppId[]>;
  requireApps: (apps: readonly AppId[]) => Promise<void>;
  options: ExternalToolOptions;
}

/** The direct tools' schemas. get_skill's schemas do not depend on the skill names. */
const directTools: Record<string, ToolDefinition> = externalToolsFor([]);

/** Direct tools that run the registry tool of the same name, with the same input and output. */
const registryTools: ReadonlySet<string> = new Set<ServerToolName>([
  "subscribe",
  "update_subscription",
  "unsubscribe",
  "list_subscriptions",
]);

/** Why an external assistant cannot run a server tool that the external policy denies. */
export function deniedToolMessage(name: string) {
  const reasons: Readonly<Record<string, string>> = externalDeniedTools;
  const reason = Object.hasOwn(reasons, name)
    ? reasons[name]
    : "Ask your owner to do this step in Substrate.";
  return `${name} is not available to external assistants. ${reason}`;
}

const unknownTool = (name: string) =>
  new ValidationError(
    `There is no tool named ${JSON.stringify(name.slice(0, 128))}. Find operations with search, then run one with execute.`,
  );

/**
 * Runs one tool call of an external assistant, in one transaction, as the assistant's actor with
 * its owner's access. The call has no turn: no lease and no local tool. Server tools run only when
 * the external policy allows them and their apps are on for the assistant; a call that needs
 * approval waits for the owner. A call with a requestId runs once; a retry returns the stored
 * result while the assistant can still see what it names.
 */
export function executeExternalTool(
  db: DatabaseExecutor,
  assistant: ExternalAssistantIdentity,
  /** itemId: the inbox item the call works on, which anchors a call that waits for the owner. */
  call: { name: string; input: ExternalToolArguments; itemId?: string },
  options: ExternalToolOptions,
): Promise<Committed<ExternalToolResult>> {
  return commit(db, async (tx) => {
    const { userId, organizationId, actorEntityId } = assistant;
    const { context, actor, userName, billing } = await workspaceContext(tx, {
      userId,
      organizationId,
      actorEntityId,
      disabledApps: assistant.disabledApps,
    });
    requireBillingAccess(billing, new Date());
    let apps: Promise<AppId[]> | undefined;
    // Read once per call, and only by a call that needs them.
    const readApps = () => (apps ??= enabledApps(context));
    const run: ExternalRun = {
      tx,
      context,
      identity: { userId, organizationId, actorEntityId: actor.entityId },
      assistant,
      agent: { ...actor, userName },
      enabledApps: readApps,
      requireApps: async (required) => {
        if (!required.length) return;
        const enabled = await readApps();
        if (required.some((app) => !enabled.includes(app))) throw new AppDisabledError();
      },
      options,
    };
    if (Object.hasOwn(directTools, call.name))
      // SAFETY: `directTools` holds exactly the direct tool names.
      return runDirectTool(run, call.name as ExternalToolName, call.input);
    if (Object.hasOwn(mcpTools, call.name))
      // SAFETY: checked against the registry's own keys.
      return runServerTool(run, call.name as keyof typeof mcpTools, call.input, call.itemId);
    throw unknownTool(call.name);
  });
}

function directHandlers(run: ExternalRun, ctx: RepositoryContext): DirectHandlers {
  const { receiving } = run.options;
  return {
    ...externalInboxTools(ctx, run.assistant),
    // The agents' own subscription tools: the assistant's kind makes its events inbox items.
    ...subscriptionTools(
      ctx,
      { organizationId: run.assistant.organizationId, userId: run.assistant.userId },
      run.assistant.assistantId,
      "external",
    ),
    ...externalFileTools(ctx, run.identity, run.assistant, run.options.files),
    get_overview: async () =>
      overview(
        run.tx,
        run.assistant,
        { name: run.agent.userName },
        await run.enabledApps(),
        receiving,
        run.options.serverUrl,
      ),
    get_skill: async (input) => skill(input, await run.enabledApps()),
    configure_receiving: (input) =>
      receiving ? receiving.configure(run.tx, input) : pollingOnly(input),
  };
}

async function runDirectTool(run: ExternalRun, name: ExternalToolName, raw: ExternalToolArguments) {
  const definition = directTools[name]!;
  // SAFETY: parsed with the schema of `name`, which its handler takes.
  const input = definition.input.parse(raw) as ExternalToolInput<ExternalToolName>;
  return once(run, {
    operation: name,
    requestId: "requestId" in input ? input.requestId : undefined,
    input,
    output: definition.output,
    work: (ctx) => {
      // SAFETY: the handler of `name` takes the input parsed with its schema.
      const handler = directHandlers(run, ctx)[name] as (value: typeof input) => Promise<object>;
      return handler(input);
    },
    replay: async (result, stored, ctx) => {
      if (registryTools.has(name))
        // SAFETY: a registry tool's input and output are the registry's, parsed above and by `once`.
        return requireToolReplay(run.tx, ctx, run.identity, run.identity.actorEntityId, {
          tool: name as ServerToolName,
          input: input as McpInput<ServerToolName>,
          stored,
          result: result as McpOutput<ServerToolName>,
        });
      if (name === "complete_upload")
        return requireOwnUpload(
          run.tx,
          run.identity,
          externalStaticTools.complete_upload.output.parse(result).file.fileId,
        );
      if (name !== "reply") return;
      // The assistant must still be able to open the message it posted.
      const reply = externalStaticTools.reply.output.parse(result);
      await requireMessage(run.tx, run.identity, reply.messageId);
      effectsFor(run.tx).replay(
        messageChangeHints({
          conversationId: reply.conversationId,
          organizationId: run.identity.organizationId,
          messageId: reply.messageId,
          threadId: reply.threadId,
        }),
      );
    },
  });
}

async function runServerTool(
  run: ExternalRun,
  name: keyof typeof mcpTools,
  raw: ExternalToolArguments,
  itemId: string | undefined,
) {
  const policy = toolCallPolicy(name, "external");
  if (policy === "deny") throw new ValidationError(deniedToolMessage(name));
  // SAFETY: the external policy allows only server tools.
  const tool = name as ServerToolName;
  // Before any input check: an assistant without the app learns that first.
  await run.requireApps(toolApps(tool));
  const definition: ToolDefinition = mcpTools[tool];
  const input = parseAgentToolInput(tool, raw);
  if (tool === "read_object_configuration" || tool === "publish_object_configuration") {
    const scope = mcpTools[tool].input.parse(input);
    await run.requireApps(requiredAppsForEntityType(scope.objectKey));
  }
  if (policy === "approval") return proposeCall(run, tool, input, itemId);
  return once(run, {
    operation: tool,
    requestId: requestIdOf(input),
    input,
    output: definition.output,
    ...((tool === "publish_object_configuration" || tool === "configure_custom_table") && {
      proposal: async (ctx: RepositoryContext) => {
        const plan =
          tool === "publish_object_configuration"
            ? await planAgentObjectConfiguration(
                ctx,
                mcpTools.publish_object_configuration.input.parse(input),
              )
            : await planTableConfiguration(ctx, mcpTools.configure_custom_table.input.parse(input));
        if (!plan.destructive) return undefined;
        return proposeExternalCall(
          ctx,
          run.identity,
          run.assistant,
          { tool, input: proposalInput(input) },
          itemId,
        );
      },
      pendingReplay: async (ctx: RepositoryContext) => {
        if (tool === "publish_object_configuration") {
          const configuration = mcpTools.publish_object_configuration.input.parse(input);
          await readAgentObjectConfiguration(ctx, configuration);
        } else {
          const configuration = mcpTools.configure_custom_table.input.parse(input);
          await ctx.requireAccess(configuration.tableId, "owner", { type: "table" });
        }
      },
    }),
    work: (ctx) => {
      const handlers = serverToolHandlers(
        ctx,
        run.identity,
        run.agent,
        { kind: "external", userAgentId: run.assistant.assistantId },
        run.options.reader ?? { bytes: unavailableContent, preview: unavailableContent },
      );
      // SAFETY: the handler for `tool` takes McpInput of `tool`.
      return (handlers[tool] as (value: typeof input) => Promise<object>)(input);
    },
    replay: (result, stored, ctx) =>
      requireToolReplay(run.tx, ctx, run.identity, run.identity.actorEntityId, {
        tool,
        input,
        stored,
        // SAFETY: `once` parsed the result with the output schema of `tool`.
        result: result as McpOutput<ServerToolName>,
      }),
  });
}

const pendingResult = (requestId: string): ExternalToolResult =>
  jsonObject.parse(
    approvalPendingResult.parse({
      status: "approval_pending",
      requestId,
      message: approvalPendingMessage,
    }),
  );

/**
 * A call that waits for the owner. Access and targets are checked now, before it waits; the call
 * is stored as an external request, and a retry with the same requestId returns the same pending
 * result from the ledger without a second request. The result is a normal tool result with a
 * status, not an error, so that a client that stops at errors still reads the request ID.
 */
async function proposeCall(
  run: ExternalRun,
  tool: ServerToolName,
  input: McpInput<ServerToolName>,
  itemId: string | undefined,
) {
  const requestId = requestIdOf(input);
  const key: RequestKey | undefined = requestId
    ? {
        organizationId: run.identity.organizationId,
        actorEntityId: run.identity.actorEntityId,
        operation: tool,
        requestId,
      }
    : undefined;
  const existing = key ? await claimToolCall(run.tx, key, input) : undefined;
  if (existing) {
    await requirePendingRecordAccess(run.context, tool, input);
    return pendingResult(pendingReceipt.parse(existing.result).approvalPending);
  }
  const id = await proposeExternalCall(
    run.context,
    run.identity,
    run.assistant,
    { tool, input: proposalInput(input) },
    itemId,
  );
  if (key) await saveRequestResult(run.tx, key, { approvalPending: id });
  return pendingResult(id);
}

/** A value parsed with a tool's output schema, as the JSON the ledger stores and callers get. */
function parsedOutput(output: z.ZodType, value: JsonValue): ExternalToolResult {
  return jsonObject.parse(JSON.parse(JSON.stringify(output.parse(value))));
}

/**
 * Runs `work` once per request ID, on the same ledger as agent tool calls: keyed by organization,
 * the assistant's actor, the tool and the request ID. A retry checks `replay` and returns the
 * stored result. Without a request ID, `work` just runs.
 */
async function once(
  run: ExternalRun,
  call: {
    operation: string;
    requestId: string | undefined;
    input: Parameters<typeof claimToolCall>[2];
    output: z.ZodType;
    proposal?: (ctx: RepositoryContext) => Promise<string | undefined>;
    pendingReplay?: (ctx: RepositoryContext) => Promise<void>;
    work: (ctx: RepositoryContext) => Promise<object>;
    replay: (
      result: ExternalToolResult,
      stored: JsonValue,
      ctx: RepositoryContext,
    ) => Promise<void>;
  },
): Promise<ExternalToolResult> {
  const { tx, context, identity } = run;
  const fresh = async (ctx: RepositoryContext) =>
    parsedOutput(call.output, JSON.parse(JSON.stringify(await call.work(ctx))));
  if (!call.requestId) return fresh(context);
  const key: RequestKey = {
    organizationId: identity.organizationId,
    actorEntityId: identity.actorEntityId,
    operation: call.operation,
    requestId: call.requestId,
  };
  // Domain writes with the same request ID record on this call's ledger row.
  const ctx = new RepositoryContext(context.db, {
    ...context.scope,
    toolCall: { tool: call.operation, requestId: call.requestId },
  });
  const existing = await claimToolCall(tx, key, call.input);
  if (existing) {
    const pending = call.proposal && pendingReceipt.safeParse(existing.result);
    if (pending?.success) {
      await call.pendingReplay?.(ctx);
      return pendingResult(pending.data.approvalPending);
    }
    const result = parsedOutput(call.output, existing.result);
    await call.replay(result, existing.result, ctx);
    return result;
  }
  const proposalId = await call.proposal?.(ctx);
  if (proposalId) {
    await saveRequestResult(tx, key, { approvalPending: proposalId });
    return pendingResult(proposalId);
  }
  const result = await fresh(ctx);
  await saveRequestResult(tx, key, result);
  return result;
}
