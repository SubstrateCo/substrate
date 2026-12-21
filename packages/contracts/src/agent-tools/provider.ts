import { approvalPendingCode } from "../agent-work/requests/proposals.ts";
import { MAX_FILE_BYTES } from "../files/input.ts";
import { substrateMcpServerId } from "../harness-runtime/mcp/connections.ts";
import { identityName } from "../harness-runtime/mcp/server-identity.ts";
import {
  FileReadError,
  type ToolCallResult,
  type ToolProvider,
  type ToolServerIdentity,
  type ToolServerScope,
} from "../harness-runtime/mcp/tools.ts";
import { inputErrorMessage } from "../results/input-error.ts";
import {
  gatewayDescriptor,
  gatewayToolNames,
  isGatewayTool,
  managedGatewayRequest,
  type ManagedGatewayPort,
} from "./gateway.ts";
import type { LocalToolProxy, WorkspaceApiProxy, WorkspaceApiResult } from "./mcp.ts";
import { toolBindingSchema, type ToolBinding } from "./tool-binding.ts";
import { uploadFilePathInput } from "./tools/files.ts";
import { operationCatalog } from "./tools/operations.ts";
import { mcpTools, type LocalToolName, type McpToolName } from "./tools/registry.ts";
import type { ToolDefinition } from "./tools/shared.ts";
import type { TurnContext } from "./turn-context.ts";
import { z, ZodObject } from "zod";

const server = {
  name: substrateMcpServerId,
  version: "1.0.0",
  instructions:
    "Call directly exposed tools as offered. For a known operation load search {name}; for an unknown operation preview with search {query} first. Reuse schemas. " +
    "Use execute {name, input} (JSON, not JavaScript). Operations are not native tool names. For records use execute {name: 'search', input}. See substrate-* skills for workflows.",
};

/**
 * The server as one agent's sessions see it: its names tell the agent's other MCP servers apart.
 * Without the workspace's name, the text names the agent and the organization ID.
 */
function serverFor({
  agentName,
  organizationId,
  organizationName,
}: ToolServerScope): ToolServerIdentity {
  const agent = identityName(agentName);
  const named = organizationName ? identityName(organizationName) : undefined;
  const workspace = named
    ? `the "${named}" workspace of Substrate`
    : `Substrate workspace ${identityName(organizationId, 64)}`;
  return {
    ...server,
    title: `Substrate · ${named ?? agent}`,
    description: `"${agent}" in ${workspace}.`,
    instructions: `This server is "${agent}", an agent in ${workspace}. ${server.instructions}`,
  };
}

const fileHint =
  "Nothing was uploaded. Correct the file or its path as the message says, then call upload_file again.";

// Keep the full draft local. Only the chosen body crosses the workspace API
// boundary, so permission checks, request replay and publication all see it.
const replyBody = mcpTools.reply.input.shape.body;
const replyDelivery = mcpTools.reply.input.extend({
  body: z.string().trim().describe(`Maximum 20000 characters to publish. ${replyBody.description}`),
  fallbackSummary: z
    .string()
    .trim()
    .min(1)
    .max(20000)
    .optional()
    .describe(
      "For a long answer, supply a standalone summary with limitations. If body exceeds 20000 characters only this summary and supplied attachments are sent. Attach the full report only when authorized.",
    ),
});

const errorHints = new Map<string, string>([
  [
    "NOT_FOUND",
    "The record does not exist or you cannot access it. Find IDs with search or a list tool; do not guess IDs.",
  ],
  [
    "INVALID_INPUT",
    "Retry only for correctable input errors. Respect scope and permission refusals.",
  ],
  ["FILE_NOT_FOUND", fileHint],
  ["FILE_OUTSIDE_FOLDERS", fileHint],
  ["FILE_TOO_LARGE", fileHint],
  ["FILE_EMPTY", fileHint],
  ["FILE_NOT_REGULAR", fileHint],
  ["FILE_CHANGED", fileHint],
  ["FILE_NAME_REJECTED", fileHint],
  [
    "CONFLICT",
    "Read the error message. If a record or schema version is stale, read it again and reconcile your changes before retrying. If requestId was reused with different input, use a new requestId. A corrected action needs a new requestId; an identical retry keeps the original.",
  ],
  [
    "UNAUTHENTICATED",
    "Stop. Tell your owner to sign in to Substrate in this workspace and start a new run.",
  ],
  [
    "FORBIDDEN",
    "This operation is not allowed in the current scope. Follow the error message. Do not retry or use another tool to bypass the restriction. Continue with permitted work.",
  ],
  ["NO_TURN", "Do not retry. Substrate tools work only while a turn is running."],
  [
    "APP_DISABLED",
    "Stop this workflow. Do not retry or use another tool to bypass the disabled app. Tell your owner the app must be enabled first.",
  ],
  [
    "DECLINED",
    "Do not retry this call or work around it. Continue with other work or tell your owner what you could not do.",
  ],
  [
    "FAILED",
    "Your owner approved this call, but it failed as the message says. Do not retry it on your own; tell your owner.",
  ],
  [
    "RESULT_UNAVAILABLE",
    "The call ran. Do not retry it. Read the record again before you continue.",
  ],
  [
    "STORAGE_QUOTA_EXCEEDED",
    "Nothing was uploaded. Do not retry. Tell your owner the workspace is out of file storage: files must be deleted or members added first.",
  ],
  [
    "BILLING_REQUIRED",
    "Stop. Do not retry any tool. Tell your owner the workspace is locked until its subscription is paid.",
  ],
  [
    approvalPendingCode,
    "Do not retry or work around it. Your owner approves or declines this exact call; the result arrives as a new item in a later turn. Continue with other work or end your turn.",
  ],
]);

function errorHint(code: string) {
  return (
    errorHints.get(code) ??
    "Retry once. If it fails again, stop and report the error to your owner."
  );
}

function searchInputError(error: z.ZodError): string {
  const message = inputErrorMessage(error, ["query"]);
  const invalidQuery = error.issues.some(
    (issue) =>
      issue.path.length === 1 &&
      issue.path[0] === "query" &&
      issue.code === "invalid_type" &&
      issue.expected === "string",
  );
  return invalidQuery ? `${message} To discover a tool, call Substrate search {name}.` : message;
}

/** A refused upload as the agent reads it: the cause, the path it gave, and where files may be. */
function uploadRefusal(path: string, { reason, folders }: FileReadError) {
  const allowed = folders.join("; ");
  switch (reason) {
    case "not-found":
      return {
        code: "FILE_NOT_FOUND",
        message: `No file at "${path}". Give the full path of an existing file inside one of these folders: ${allowed}.`,
      };
    case "outside-folders":
      return {
        code: "FILE_OUTSIDE_FOLDERS",
        message: `"${path}" is outside the folders you can upload from: ${allowed}. Copy the file into one of them, then upload the copy by its full path.`,
      };
    case "too-large":
      return {
        code: "FILE_TOO_LARGE",
        message: `"${path}" is larger than 5 MiB. Upload a smaller file: compress it, shorten it or split it.`,
      };
    case "empty":
      return {
        code: "FILE_EMPTY",
        message: `"${path}" has no content. Write the file first, then upload it.`,
      };
    case "not-a-file":
      return {
        code: "FILE_NOT_REGULAR",
        message: `"${path}" is a folder or a special file. Upload one regular file by its full path.`,
      };
    case "symlink":
      return {
        code: "FILE_NOT_REGULAR",
        message: `"${path}" is a symlink or passes through one. Upload the real file by its own full path inside one of these folders: ${allowed}.`,
      };
    case "changed":
      return {
        code: "FILE_CHANGED",
        message: `"${path}" changed while it was read. Wait until it is completely written, then upload it again.`,
      };
  }
}

function isToolName(name: string): name is McpToolName {
  return Object.hasOwn(mcpTools, name);
}

function isLocalTool(name: McpToolName): name is LocalToolName {
  return mcpTools[name].scope === "local";
}

function downloadToSessionFolder(
  data: z.output<typeof mcpTools.download_file.output>,
): ToolCallResult {
  const { data: base64, ...file } = data;
  return {
    success: true,
    data: file,
    download: {
      id: file.file.type === "file_record" ? file.file.recordId : file.file.attachmentId,
      filename: file.filename,
      base64,
    },
  };
}

function imageBlock(read: z.output<typeof mcpTools.read_file.output>): ToolCallResult | undefined {
  if (read.content.kind !== "image") return undefined;
  const { data: image, mimeType } = read.content;
  return {
    success: true,
    data: { ...read, content: { kind: "image", mimeType } },
    image: { data: image, mimeType },
  };
}

/** The runtime turns these results into a saved file or an image, so they differ from output. */
const fileResultTools: ReadonlySet<McpToolName> = new Set(["download_file", "read_file"]);

/**
 * The same schema with a shorter JSON Schema. A format such as uuid or date-time says enough, so
 * its regular expression goes, and so do length limits: both only cost context in every session.
 * Calls are still checked against the full schema.
 */
function published<Schema extends z.ZodType>(schema: Schema, io: "input" | "output"): Schema {
  const { $schema: _, ...json } = z.toJSONSchema(schema, {
    io,
    unrepresentable: "any",
    override({ jsonSchema }) {
      if (jsonSchema.format) delete jsonSchema.pattern;
      delete jsonSchema.maxLength;
      delete jsonSchema.maxItems;
      if (jsonSchema.minLength === 1) delete jsonSchema.minLength;
      if (jsonSchema.maximum === Number.MAX_SAFE_INTEGER) delete jsonSchema.maximum;
    },
  });
  return schema.meta(json);
}

/** MCP requires an object root. Record variants already return objects; keep their exact schema. */
function publishedOutput(name: McpToolName, output: z.ZodType) {
  if (name === "get_record") {
    const schema = z.toJSONSchema(published(output, "output"), { io: "output" });
    const { $schema: _, ...variants } = schema;
    return z
      .object({})
      .catchall(z.json())
      .meta({ ...variants, type: "object" });
  }
  return output instanceof ZodObject && !fileResultTools.has(name)
    ? published(output, "output")
    : undefined;
}

interface AgentToolHandlers {
  managed?: ManagedGatewayPort;
  /** Receives server tool calls. */
  workspace?: WorkspaceApiProxy;
  /** Receives local tool calls. */
  local?: LocalToolProxy;
}

/** Substrate's tools for the harness runtime. A turn binds its server TurnContext. */
export function agentToolProvider(handlers: AgentToolHandlers = {}): ToolProvider<ToolBinding> {
  return {
    server,
    serverFor,
    discovery: {
      search: "search",
      execute: "execute",
      direct: ["reply", "save_handoff", "update_memory", ...gatewayToolNames],
      catalog: operationCatalog,
    },
    pagingFields: ["nextCursor"],
    describe(name) {
      if (isGatewayTool(name)) return gatewayDescriptor(name);
      if (!isToolName(name)) return undefined;
      const tool: ToolDefinition = mcpTools[name];
      return {
        title: tool.title,
        description: tool.description,
        preload: name === "reply" || name === "update_memory" || name === "save_handoff",
        input: published(
          name === "upload_file"
            ? uploadFilePathInput
            : name === "reply"
              ? replyDelivery
              : tool.input,
          "input",
        ),
        inputError: name === "search" ? searchInputError : undefined,
        output: publishedOutput(name, tool.output),
        readOnly: tool.readOnly,
        destructive: tool.destructive ?? false,
        idempotent: tool.readOnly || (tool.idempotent ?? false),
      };
    },
    bind(context, turnId) {
      const turn = toolBindingSchema.parse(context);
      if (turn.turnId !== turnId) throw new Error("Turn context belongs to another turn.");
      return turn;
    },
    available(tool, binding) {
      if (isGatewayTool(tool)) return binding.managedTools !== false;
      return (
        !isToolName(tool) ||
        !isLocalTool(tool) ||
        binding.localTools === undefined ||
        binding.localTools.includes(tool)
      );
    },
    async call({ tool, input, organizationId, agentId, sessionId, binding, readFile }) {
      if (isGatewayTool(tool)) {
        if (binding.managedTools === false)
          throw new Error("Managed tools unavailable in this turn.");
        if (!handlers.managed) throw new Error("Managed gateway unavailable.");
        const parsed = gatewayDescriptor(tool).input.parse(input);
        const operation = {
          gateway_list: "list",
          gateway_describe: "describe",
          gateway_call: "call",
        }[tool];
        const requestId = parsed.requestId ?? crypto.randomUUID();
        return handlers.managed(
          managedGatewayRequest.parse({
            ...parsed,
            operation,
            organizationId,
            agentId,
            turn: { turnId: binding.turnId, attempt: binding.attempt },
            requestId,
          }),
        );
      }
      if (!isToolName(tool)) throw new Error("Unknown tool");
      const turn: TurnContext = { turnId: binding.turnId, attempt: binding.attempt };
      let result: WorkspaceApiResult;
      if (tool === "reply") {
        const { fallbackSummary, ...reply } = replyDelivery.parse(input);
        if (!replyBody.safeParse(reply.body).success) {
          if (!fallbackSummary)
            return {
              success: false,
              error: {
                code: "INVALID_INPUT",
                message:
                  "Nothing was posted. Send a standalone summary under 20000 characters with a new requestId. Include limitations. Attach the full report only if authorized; if unavailable, explain the gap in the summary.",
              },
            };
          reply.body = fallbackSummary;
        }
        input = mcpTools.reply.input.parse(reply);
      }
      if (tool === "upload_file") {
        const upload = uploadFilePathInput.parse(input);
        if (!readFile) throw new Error("Local file reading is unavailable.");
        let file: Awaited<ReturnType<typeof readFile>>;
        try {
          file = await readFile(upload.path, MAX_FILE_BYTES);
        } catch (error) {
          // Any other failure is not the agent's to correct: it becomes an unavailable operation.
          if (!(error instanceof FileReadError)) throw error;
          return { success: false, error: uploadRefusal(upload.path, error) };
        }
        const bytes = mcpTools.upload_file.input.safeParse({
          requestId: upload.requestId,
          filename: file.filename,
          contentType: upload.contentType,
          data: Buffer.from(file.bytes).toString("base64"),
        });
        if (!bytes.success)
          return {
            success: false,
            error: {
              code: "FILE_NAME_REJECTED",
              message: `The file name "${file.filename}" cannot be stored. Use a name of at most 255 characters without control characters, then upload it again.`,
            },
          };
        input = bytes.data;
      }
      if (isLocalTool(tool)) {
        if (!handlers.local) throw new Error("Local tools unavailable");
        result = await handlers.local({ tool, sessionId, organizationId, agentId, turn, input });
      } else {
        if (!handlers.workspace) throw new Error("Workspace API unavailable");
        result = await handlers.workspace({ tool, organizationId, agentId, turn, input });
      }
      if (!result.success) return { success: false, error: result.error };
      const data = mcpTools[tool].output.parse(result.data);
      if (tool === "download_file")
        return downloadToSessionFolder(mcpTools.download_file.output.parse(data));
      if (tool === "read_file")
        return imageBlock(mcpTools.read_file.output.parse(data)) ?? { success: true, data };
      return { success: true, data };
    },
    outputPolicy(name) {
      if (isGatewayTool(name)) return "inline";
      if (!isToolName(name)) return "offload";
      const tool: ToolDefinition = mcpTools[name];
      return tool.outputPolicy ?? "offload";
    },
    errorHint,
    replaySafe(name) {
      return !isGatewayTool(name);
    },
  };
}
