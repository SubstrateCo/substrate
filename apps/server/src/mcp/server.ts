import {
  mcpTools,
  toolCallPolicy,
  type ToolDefinition,
} from "@substrate/contracts/agent-tools/tools";
import {
  externalExecuteInput,
  externalProviderInfo,
} from "@substrate/contracts/external-assistants";
import {
  externalInstructions,
  externalServerInfo,
} from "@substrate/contracts/external-assistants/guidance";
import { externalToolsFor } from "@substrate/contracts/external-assistants/tools";
import { DiscoveryError } from "@substrate/contracts/harness-runtime/discovery";
import type { ServiceErrorCode } from "@substrate/contracts/result";
import { ValidationError } from "@substrate/database";
import {
  deniedToolMessage,
  externalToolCatalog,
  type ExternalAssistantIdentity,
  type ExternalToolCatalog,
} from "@substrate/database/external-assistants";

import { createServiceResult, ServiceError } from "../shared/service-result";
import { discoveryTools, searchOperations, toolSchemas } from "./discovery";
import { serveEvents } from "./events";
import type { ExternalMcpService } from "./service";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type CallToolResult,
  type Implementation,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { z, ZodError } from "zod";

/** The stable machine name. initialize adds the assistant's title and description. */
const serverInfo: Implementation = { name: "substrate", version: "1.0.0" };

const rpcMessage = z.looseObject({ method: z.string().optional() });
/** A JSON-RPC message or batch, as far as the endpoint reads it. The SDK checks the rest. */
export const rpcBody = z.union([rpcMessage, z.array(rpcMessage)]);
export type RpcBody = z.output<typeof rpcBody>;

/** Tool arguments: a JSON object. Each tool's own schema checks the fields. */
const toolArguments = z.record(z.string(), z.json());

/** The direct tool names. get_skill's name does not depend on the skills. */
const directNames: ReadonlySet<string> = new Set(Object.keys(externalToolsFor([])));

function describe(name: string, tool: ToolDefinition): Tool {
  const { input, output } = toolSchemas(tool);
  const described: Tool = {
    name,
    title: tool.title,
    description: tool.description,
    // SAFETY: every tool input is a flat object schema, so its JSON Schema has type "object".
    inputSchema: input as Tool["inputSchema"],
    annotations: {
      title: tool.title,
      readOnlyHint: tool.readOnly,
      destructiveHint: tool.destructive,
      idempotentHint: tool.idempotent,
      openWorldHint: false,
    },
  };
  if (output) {
    // SAFETY: only object output schemas are converted, so this has type "object" too.
    described.outputSchema = output as NonNullable<Tool["outputSchema"]>;
  }
  return described;
}

const toolLists = new WeakMap<ExternalToolCatalog, Tool[]>();

/**
 * The direct tools, then search and execute. Built once per set of enabled apps. Descriptions
 * name no assistant or workspace: clients cache tool lists, and names in every description would
 * cost context. get_overview says which assistant and workspace this server is.
 */
function toolList(catalog: ExternalToolCatalog) {
  let tools = toolLists.get(catalog);
  if (!tools) {
    tools = [...catalog.direct, ...Object.entries(discoveryTools)].map(([name, tool]) =>
      describe(name, tool),
    );
    toolLists.set(catalog, tools);
  }
  return tools;
}

/** Why `search` does not offer an operation, and what to do instead. */
function unavailable(name: string) {
  if (!Object.hasOwn(mcpTools, name))
    return directNames.has(name)
      ? `${name} is a direct tool. Call it directly; tools/list shows its schema.`
      : `There is no operation named ${JSON.stringify(name)}. Find operations with search { query }.`;
  // SAFETY: checked against the registry's own keys.
  if (toolCallPolicy(name as keyof typeof mcpTools, "external") === "deny")
    return deniedToolMessage(name);
  return `${name} needs an app that is off for you. Tell your owner the app must be enabled first.`;
}

function success(data: NonNullable<CallToolResult["structuredContent"]>): CallToolResult {
  return { structuredContent: data, content: [{ type: "text", text: JSON.stringify(data) }] };
}

/** What the assistant should do after each kind of failure. */
const hints: Partial<Record<ServiceErrorCode, string>> = {
  INVALID_INPUT: "Correct the input as the message says, then retry.",
  APP_DISABLED:
    "Stop this workflow. Do not retry or use another tool to bypass the disabled app. Tell your owner the app must be enabled first.",
  NOT_FOUND:
    "The record does not exist or you cannot access it. Find IDs with search or a list tool; do not guess IDs.",
  CONFLICT:
    "Read the current state again. Retry only if the change still applies, with a new requestId for a new action.",
  FORBIDDEN: "Do not retry. Tell your owner what you could not do.",
};

/** The failure text for a code, where the shared service message speaks to an organization. */
const messages: Partial<Record<ServiceErrorCode, string>> = {
  APP_DISABLED: "This app is off for you.",
};

function failure(code: ServiceErrorCode, message: string): CallToolResult {
  const text = JSON.stringify({
    code,
    message: messages[code] ?? message,
    hint: hints[code] ?? "Retry once. If it fails again, stop and tell your owner.",
  });
  return { isError: true, content: [{ type: "text", text }] };
}

/** Names each bad field. `prefix` is where the checked object sits in the caller's arguments. */
function invalidFields(error: ZodError, prefix: string) {
  return error.issues
    .map((issue) => {
      const path = [prefix, ...issue.path.map(String)].filter(Boolean).join(".");
      return `${path || "arguments"}: ${issue.message}`;
    })
    .join("; ");
}

/** The JSON-RPC methods of a message or a batch. */
function methodsOf(body: RpcBody) {
  return new Set([body].flat().flatMap((message) => (message.method ? [message.method] : [])));
}

/**
 * Answers one MCP request of an authenticated assistant: a stateless server with one JSON
 * response. initialize and tools/list read the assistant's setup once; tools/call reads it only
 * for search. Null when the assistant's owner can no longer act in the workspace.
 */
export async function handleMcpRequest(
  service: ExternalMcpService,
  assistant: ExternalAssistantIdentity,
  request: Request,
  body: RpcBody,
): Promise<Response | null> {
  let setup: ReturnType<ExternalMcpService["setup"]> | undefined;
  const readSetup = async () => {
    const found = await (setup ??= service.setup(assistant));
    if (!found) throw new ServiceError("NOT_FOUND", "Item not found or access denied.");
    return found;
  };
  const methods = methodsOf(body);
  let instructions: string | undefined;
  let info: Implementation = serverInfo;
  if (methods.has("initialize") || methods.has("tools/list")) {
    const found = await (setup ??= service.setup(assistant));
    if (!found) return null;
    if (methods.has("initialize")) {
      instructions = externalInstructions(found);
      // Which assistant and workspace this server is, for a client with several connected.
      info = { ...serverInfo, ...externalServerInfo(found) };
    }
  }
  // Capabilities are registered on the low-level server, not passed to McpServer: given them,
  // McpServer installs its own tool handlers and advertises listChanged, which a stateless server
  // can never send. The handlers below serve memoised lists and keep error text in this file.
  const mcp = new McpServer(info, { instructions });
  mcp.server.registerCapabilities({ tools: {} });
  // Only for a provider whose client subscribes to events by itself.
  if (service.events && externalProviderInfo[assistant.provider].wake.includes("mcp_event"))
    serveEvents(mcp, assistant, service.events);
  mcp.server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: toolList(externalToolCatalog((await readSetup()).enabledApps)),
  }));
  mcp.server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    const { name } = params;
    // Where the checked object sits in the caller's arguments, for zod errors.
    let prefix = "";
    const call = async () => {
      const args = toolArguments.parse(params.arguments ?? {});
      if (name === "search")
        return searchOperations(
          externalToolCatalog((await readSetup()).enabledApps).server,
          args,
          unavailable,
        );
      if (name === "execute") {
        const operation = externalExecuteInput.parse(args);
        prefix = "input";
        if (directNames.has(operation.name))
          throw new ValidationError(
            `${operation.name} is a direct tool. Call it directly, not through execute.`,
          );
        if (Object.hasOwn(discoveryTools, operation.name))
          throw new ValidationError(`execute runs operations. Call ${operation.name} directly.`);
        return service.execute(assistant, operation.name, operation.input, operation.itemId);
      }
      if (directNames.has(name)) return service.execute(assistant, name, args);
      throw new ValidationError(
        `There is no tool named ${JSON.stringify(name.slice(0, 128))}. Call tools/list for the tools, and find other operations with search.`,
      );
    };
    // The tool name and error class only: messages and input can carry workspace content.
    const run = createServiceResult((_message, error) =>
      console.error("External assistant tool failed", name, error),
    );
    const result = await run(async () => {
      try {
        return await call();
      } catch (error) {
        if (error instanceof ZodError)
          throw new ServiceError("INVALID_INPUT", `Invalid input. ${invalidFields(error, prefix)}`);
        if (error instanceof DiscoveryError) throw new ServiceError("INVALID_INPUT", error.message);
        throw error;
      }
    });
    return result.success ? success(result.data) : failure(result.error.code, result.error.message);
  });
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await mcp.connect(transport);
  try {
    return await transport.handleRequest(request, { parsedBody: body });
  } finally {
    await mcp.close();
  }
}
