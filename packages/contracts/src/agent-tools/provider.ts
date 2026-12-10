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
import type { LocalToolProxy, WorkspaceApiProxy, WorkspaceApiResult } from "./mcp.ts";
import { uploadFilePathInput } from "./tools/files.ts";
import { mcpTools, type LocalToolName, type McpToolName } from "./tools/registry.ts";
import type { ToolDefinition } from "./tools/shared.ts";
import { turnContextSchema, type TurnContext } from "./turn-context.ts";
import { z, ZodObject } from "zod";

const server = {
  name: substrateMcpServerId,
  version: "1.0.0",
  instructions:
    "Substrate holds workspace search, messages and the records of the enabled workspace apps. " +
    "Call directly exposed tools, such as reply, as offered; do not discover them again. For a known operation use substrate search {name} for its exact schema. For an unknown operation use substrate search {query} for previews, then search {name}. Reuse schemas already in context. " +
    "Run operations with substrate execute {name, input}; this is JSON, not JavaScript. Operation names are not native tool names. Harness discovery only loads missing Substrate entry tools. " +
    "Substrate search discovers operations, not records. For workspace records, load search {name: 'search'} if needed, then execute {name: 'search', input} with the workspace query and filters. " +
    "The substrate-* skills explain multi-step workflows. Only tools offered to this session are available.",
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

// oxlint-disable-next-line deslop/prefer-literal-union -- Workspace errors use an open string code; unknown codes need the default hint.
function errorHint(code: string) {
  switch (code) {
    case "NOT_FOUND":
      return "The record does not exist or you cannot access it. Find IDs with search or a list tool; do not guess IDs.";
    case "INVALID_INPUT":
      return "Correct the input as the message says, then retry.";
    case "FILE_NOT_FOUND":
    case "FILE_OUTSIDE_FOLDERS":
    case "FILE_TOO_LARGE":
    case "FILE_EMPTY":
    case "FILE_NOT_REGULAR":
    case "FILE_CHANGED":
    case "FILE_NAME_REJECTED":
      return "Nothing was uploaded. Correct the file or its path as the message says, then call upload_file again.";
    case "CONFLICT":
      return "Read the error message. If a record or schema version is stale, read it again and reconcile your changes before retrying. If requestId was reused with different input, use a new requestId. A corrected action needs a new requestId; an identical retry keeps the original.";
    case "UNAUTHENTICATED":
    case "FORBIDDEN":
      return "Stop. Tell your owner to sign in to Substrate in this workspace and start a new run.";
    case "NO_TURN":
      return "Do not retry. Substrate tools work only while a turn is running.";
    case "APP_DISABLED":
      return "Stop this workflow. Do not retry or use another tool to bypass the disabled app. Tell your owner the app must be enabled first.";
    case "DECLINED":
      return "Do not retry this call or work around it. Continue with other work or tell your owner what you could not do.";
    case "FAILED":
      return "Your owner approved this call, but it failed as the message says. Do not retry it on your own; tell your owner.";
    case "RESULT_UNAVAILABLE":
      return "The call ran. Do not retry it. Read the record again before you continue.";
    case "STORAGE_QUOTA_EXCEEDED":
      return "Nothing was uploaded. Do not retry. Tell your owner the workspace is out of file storage: files must be deleted or members added first.";
    case "BILLING_REQUIRED":
      return "Stop. Do not retry any tool. Tell your owner the workspace is locked until its subscription is paid.";
    case approvalPendingCode:
      return "Do not retry or work around it. Your owner approves or declines this exact call; the result arrives as a new item in a later turn. Continue with other work or end your turn.";
    default:
      return "Retry once. If it fails again, stop and report the error to your owner.";
  }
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
  /** Receives server tool calls. */
  workspace?: WorkspaceApiProxy;
  /** Receives local tool calls. */
  local?: LocalToolProxy;
}

/** Substrate's tools for the harness runtime. A turn binds its server TurnContext. */
export function agentToolProvider(handlers: AgentToolHandlers = {}): ToolProvider<TurnContext> {
  return {
    server,
    serverFor,
    discovery: {
      search: "search",
      execute: "execute",
      direct: ["reply", "save_handoff", "update_memory"],
    },
    pagingFields: ["nextCursor"],
    describe(name) {
      if (!isToolName(name)) return undefined;
      const tool: ToolDefinition = mcpTools[name];
      return {
        title: tool.title,
        description: tool.description,
        preload: name === "reply" || name === "update_memory" || name === "save_handoff",
        input: published(name === "upload_file" ? uploadFilePathInput : tool.input, "input"),
        output: publishedOutput(name, tool.output),
        readOnly: tool.readOnly,
        destructive: tool.destructive ?? false,
        idempotent: tool.readOnly || (tool.idempotent ?? false),
      };
    },
    bind(context, turnId) {
      const turn = turnContextSchema.parse(context);
      if (turn.turnId !== turnId) throw new Error("Turn context belongs to another turn.");
      return turn;
    },
    async call({ tool, input, organizationId, agentId, sessionId, binding: turn, readFile }) {
      if (!isToolName(tool)) throw new Error("Unknown tool");
      let result: WorkspaceApiResult;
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
      if (!isToolName(name)) return "offload";
      const tool: ToolDefinition = mcpTools[name];
      return tool.outputPolicy ?? "offload";
    },
    errorHint,
  };
}
