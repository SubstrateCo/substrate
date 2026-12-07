import { approvalPendingCode } from "../agent-work/requests/proposals.ts";
import { MAX_FILE_BYTES } from "../files/input.ts";
import { substrateMcpServerId } from "../harness-runtime/mcp/connections.ts";
import type { ToolCallResult, ToolProvider } from "../harness-runtime/mcp/tools.ts";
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

// oxlint-disable-next-line deslop/prefer-literal-union -- Workspace errors use an open string code; unknown codes need the default hint.
function errorHint(code: string) {
  switch (code) {
    case "NOT_FOUND":
      return "The record does not exist or you cannot access it. Find IDs with search or a list tool; do not guess IDs.";
    case "INVALID_INPUT":
      return "Correct the input as the message says, then retry.";
    case "CONFLICT":
      return "This requestId was already used with different input. Use a new requestId for a new action.";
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
    case approvalPendingCode:
      return "Do not retry or work around it. Your owner approves or declines this exact call; the result arrives as a new item in a later turn. Continue with other work or end your turn.";
    default:
      return "Retry once. If it fails again, stop and report the error to your owner.";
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

/** The output schema code-mode harnesses see. MCP requires an object, so a union is left out. */
function publishedOutput(name: McpToolName, output: z.ZodType) {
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
        try {
          const upload = uploadFilePathInput.parse(input);
          if (!readFile) throw new Error("Local file reading is unavailable.");
          const file = await readFile(upload.path, MAX_FILE_BYTES);
          input = mcpTools.upload_file.input.parse({
            requestId: upload.requestId,
            filename: file.filename,
            contentType: upload.contentType,
            data: Buffer.from(file.bytes).toString("base64"),
          });
        } catch {
          return {
            success: false,
            error: {
              code: "INVALID_INPUT",
              message:
                "Upload a nonempty regular file of at most 5 MiB inside your working folder. Symlinks and outside paths are not allowed.",
            },
          };
        }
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
