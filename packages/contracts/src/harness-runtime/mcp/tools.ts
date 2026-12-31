import type { ImageMimeType } from "../../files/mime.ts";
import type { DiscoveryCatalog } from "./discovery.ts";
import { z } from "zod";

const jsonValue = z.json();
export type JsonValue = z.infer<typeof jsonValue>;
/** A JSON object, such as a tool call's parsed input or its result data. */
export type JsonObject = { [field: string]: JsonValue };

/** MCP results larger than this are written to the agent folder and returned as a reference. */
export const mcpOutputOffloadBytes = 8 * 1024;
const offloadedOutput = z.object({
  summary: z.string(),
  truncated: z.literal(true),
  path: z.string(),
  bytes: z.number().int(),
});
export type OffloadedOutput = z.infer<typeof offloadedOutput>;

/** The host MCP server as native agents see it. */
export interface ToolServerIdentity {
  name: string;
  version: string;
  /** A display name that tells this server apart from the agent's other MCP servers. */
  title?: string;
  description?: string;
  instructions: string;
}

/** Whom a session's host MCP server serves. */
export interface ToolServerScope {
  agentName: string;
  organizationId: string;
  /** Absent when the host does not know it; the server then names the organization by ID. */
  organizationName?: string;
}

/** A host tool as the runtime's MCP servers offer it. */
export interface ToolDescriptor {
  title: string;
  description: string;
  /** Ask supporting harnesses to load this tool without a discovery step. */
  preload?: boolean;
  /** Both MCP servers validate call input with it before the provider receives the call. */
  input: z.ZodType<JsonObject>;
  /** Safe correction for a rejected operation input; never include submitted values. */
  inputError?(error: z.ZodError): string;
  /**
   * The result data, published as the tool's output schema so that code-mode harnesses can type
   * it. Leave it out when a result is not this object, such as a saved file or an image.
   */
  output?: z.ZodObject;
  readOnly: boolean;
  destructive: boolean;
  idempotent: boolean;
}

/**
 * What the runtime may do with a successful result.
 * offload: inline when small, else written to the session folder and returned as a reference.
 * inline: always inline, never written to the session folder.
 */
export type ToolOutputPolicy = "offload" | "inline";

/** Why the runtime did not read a session file. */
export type FileReadFailure =
  | "not-found"
  | "outside-folders"
  | "not-a-file"
  | "symlink"
  | "empty"
  | "too-large"
  | "changed";

/** A refused file read. `folders` are the absolute folders the session may read a file from. */
export class FileReadError extends Error {
  override readonly name = "FileReadError";
  constructor(
    readonly reason: FileReadFailure,
    readonly folders: readonly string[],
  ) {
    super(`File read refused: ${reason}.`);
  }
}

/** One tool call on a session's lease, during a bound turn. */
export interface ToolCall<Binding> {
  /**
   * Reads one bounded regular file from the session's working folder or its own folder; never
   * follows symlinks. A relative path starts at the working folder. Throws FileReadError for a
   * file it refuses.
   */
  readFile?: (path: string, maxBytes: number) => Promise<{ filename: string; bytes: Uint8Array }>;
  tool: string;
  /** The output of the tool's input schema. */
  input: JsonObject;
  organizationId: string;
  agentId: string;
  /** The runtime session that owns the lease. */
  sessionId: string;
  /** What the provider's bind returned for the turn. */
  binding: Binding;
}

export type ToolCallResult =
  | {
      success: false;
      /** Returned to the agent with the provider's hint for the code. */
      error: { code: string; message: string; [field: string]: JsonValue };
    }
  | {
      success: true;
      data: JsonObject;
      /** An image the model sees as an image block after data. The result stays inline. */
      image?: { data: string; mimeType: ImageMimeType };
      /**
       * File bytes the runtime writes to the session folder instead of the model's context. The
       * agent receives data with the file's relative path.
       */
      download?: { id: string; filename: string; base64: string };
    };

/**
 * The host's tools. The runtime serves them on each session's MCP lease, binds one turn at a
 * time, and keeps their names, results and errors opaque.
 */
export interface ToolProvider<Binding = unknown> {
  readonly server: ToolServerIdentity;
  /** The server as one agent's sessions see it. Without it, every session gets `server`. */
  serverFor?(scope: ToolServerScope): ToolServerIdentity;
  /** Optional compact discovery surface. Names and direct operations belong to the host. */
  readonly discovery?: {
    search: string;
    execute: string;
    direct: readonly string[];
    catalog?(names: readonly string[]): DiscoveryCatalog;
  };
  /** Result fields that say whether a list page has more. Offload summaries name them. */
  readonly pagingFields: readonly string[];
  /** False for external effects that lack the host's durable replay guarantees. */
  replaySafe?(tool: string): boolean;
  /** The tool's MCP description, or undefined for a name the provider does not know. */
  describe(tool: string): ToolDescriptor | undefined;
  /** A safe correction for a retired name. Other unavailable names remain private. */
  unavailableTool?: (tool: string) => string | undefined;
  /** Validates a turn command's context for the turn. Throws when it does not belong to it. */
  bind(context: JsonValue, turnId: string): Binding;
  /** Further restricts leased tools for a bound turn, including discovery and execution. */
  available?(tool: string, binding: Binding): boolean;
  /** Runs one call. A thrown error reaches the agent as an unavailable operation. */
  call(call: ToolCall<Binding>): Promise<ToolCallResult>;
  outputPolicy(tool: string): ToolOutputPolicy;
  /** What the agent should do next after an error with this code, also for unknown codes. */
  errorHint(code: string): string;
}
