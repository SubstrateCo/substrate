import {
  type JsonObject,
  type OffloadedOutput,
  type ToolCallResult,
  type ToolDescriptor,
  type ToolProvider,
  type ToolServerIdentity,
} from "@substrate/contracts/harness-runtime";
import { selectOperation } from "@substrate/contracts/harness-runtime/discovery";

import { diagnosticError, diagnosticLog } from "../acp/connection/diagnostics.ts";
import type { HarnessError } from "../errors.ts";
import type { JsonValue } from "../json.ts";
import { runtimeLimits } from "../limits.ts";
import {
  closeFailures,
  nativeCall,
  NativeLifecycleError,
  type Lifecycle,
  unwrapNativeError,
} from "../native.ts";
import { readSessionFile, saveDownload, type SavedDownload } from "../session-files/files.ts";
import { offloadOutput } from "../session-files/offload.ts";
import { shutdown, listen } from "./loopback.ts";
import { toolDiscovery } from "./tool-discovery.ts";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { Cause, Effect, Exit, FiberSet, Scope, Semaphore } from "effect";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type RequestListener, type Server } from "node:http";

const { leaseIdleTtlMs, requestTimeoutMs, headersTimeoutMs, requestMaxBytes, leaseTokenBytes } =
  runtimeLimits.mcp;

export interface McpLeaseOptions {
  organizationId: string;
  agentId: string;
  /** Names the agent in the server's title and instructions, when the provider supports it. */
  agentName?: string;
  /** Names the agent's workspace there too. */
  organizationName?: string;
  sessionId: string;
  tools: readonly string[];
  folder: string;
  /**
   * Where the session works when that is not `folder`. Tools may read files from both; the
   * runtime writes only into `folder`.
   */
  workingFolder?: string;
}

type McpLog = (event: string, fields: Record<string, string | number | boolean | null>) => void;

/** A tools/call result. Both MCP SDK generations accept this shape. */
export type McpToolResult = {
  isError?: boolean;
  content: [{ type: "text"; text: string }, ...{ type: "image"; data: string; mimeType: string }[]];
  structuredContent?: JsonObject | OffloadedOutput | SavedDownload;
};

interface LeaseTurn<Binding> {
  turnId: string;
  binding: Binding;
}

export interface McpToolEndpoint {
  readonly server: ToolServerIdentity;
  readonly tools: readonly string[];
  config(name: string): ReturnType<typeof mcpToolConfig>;
  /** False once the lease is revoked or expired. A use renews an unexpired lease. */
  touch(): boolean;
  /** Input must already match the tool's input schema; both MCP servers validate it first. */
  call(name: string, input: JsonObject): Promise<McpToolResult>;
}

/**
 * A stable MCP endpoint for one native session. Calls succeed only while a turn is bound: the
 * host binds the turn at each turn and unbinds it when the turn ends.
 */
export interface McpLease<Binding = unknown> {
  server: string;
  http(): Lifecycle<{ url: string; token: string }>;
  organizationId: string;
  agentId: string;
  sessionId: string;
  /**
   * The lease's tools for in-process transports. Set on every lease from createStartupMcp;
   * absent on test doubles, which then reach agents only over HTTP.
   */
  endpoint?: McpToolEndpoint;
  bind(turn: LeaseTurn<Binding>): void;
  unbind(): void;
  revoke(): void;
}

function mcpToolConfig(tool: ToolDescriptor) {
  return {
    title: tool.title,
    description: tool.description,
    inputSchema: tool.input,
    outputSchema: tool.output,
    // agy 1.5.26+ and Claude Code defer tools unless marked for eager discovery.
    // https://code.claude.com/docs/en/mcp#per-tool-alwaysload
    _meta: tool.preload
      ? { "anthropic/alwaysLoad": true, "antigravity/alwaysLoad": true }
      : undefined,
    annotations: {
      title: tool.title,
      readOnlyHint: tool.readOnly,
      destructiveHint: tool.destructive,
      idempotentHint: tool.idempotent,
      openWorldHint: false,
    },
  };
}

interface LeaseState<Binding> {
  options: McpLeaseOptions;
  expires: number;
  context?: LeaseTurn<Binding>;
  outputs: Map<string, number>;
  endpoint: McpToolEndpoint;
}

const unavailable: McpToolResult = {
  isError: true,
  content: [
    {
      type: "text",
      text: "Workspace operation unavailable. Check the session, workspace and agent access before retrying.",
    },
  ],
};

function jsonResult(structured: NonNullable<McpToolResult["structuredContent"]>): McpToolResult {
  return {
    structuredContent: structured,
    content: [{ type: "text", text: JSON.stringify(structured) }],
  };
}

function toolError(
  error: { code: string; message: string; [field: string]: JsonValue },
  hint: string,
): McpToolResult {
  return {
    isError: true,
    content: [{ type: "text", text: JSON.stringify({ ...error, hint }) }],
  };
}

const fileResult = Effect.fnUntraced(function* (
  result: Extract<ToolCallResult, { success: true }>,
  folder: string,
  turnId: string,
): Effect.fn.Return<McpToolResult | undefined, HarnessError | NativeLifecycleError> {
  if (result.download)
    return jsonResult(yield* saveDownload(folder, turnId, result.download, result.data));
  if (!result.image) return undefined;
  const { data, mimeType } = result.image;
  return {
    structuredContent: result.data,
    content: [
      { type: "text", text: JSON.stringify(result.data) },
      { type: "image", data, mimeType },
    ],
  };
});

function callTool<Binding>(
  lease: LeaseState<Binding>,
  provider: ToolProvider<Binding>,
  live: () => boolean,
  name: string,
  input: JsonObject,
  log: McpLog,
): Effect.Effect<McpToolResult> {
  const started = Date.now();
  const { organizationId, agentId, sessionId, folder, workingFolder } = lease.options;
  const turnId = lease.context?.turnId ?? null;
  let operationReported = false;
  const record = (
    event: string,
    level: string,
    fields: Record<string, string | number | boolean | null> = {},
  ) =>
    log(event, {
      level,
      tool: name,
      turnId,
      ms: Date.now() - started,
      ...fields,
      organizationId,
      agentId,
      sessionId,
    });
  return Effect.gen(function* (): Effect.fn.Return<
    McpToolResult,
    NativeLifecycleError | HarnessError
  > {
    if (!live()) throw new Error("Credential revoked or expired");
    if (!lease.options.tools.includes(name)) throw new Error("Tool not offered on this lease");
    const turn = lease.context;
    const outputs = lease.outputs;
    if (!turn)
      return toolError(
        { code: "NO_TURN", message: "No turn is running for this session." },
        provider.errorHint("NO_TURN"),
      );
    if (provider.available && !provider.available(name, turn.binding)) {
      record("mcp.tool.failed", "warn", { code: "unavailable" });
      return unavailable;
    }
    const result = yield* nativeCall(() =>
      provider.call({
        tool: name,
        input,
        organizationId,
        agentId,
        sessionId,
        binding: turn.binding,
        readFile: (path, maxBytes) => {
          if (!live() || lease.context !== turn)
            throw new Error("The file read belongs to an inactive turn.");
          return readSessionFile(
            workingFolder ? [workingFolder, folder] : [folder],
            path,
            maxBytes,
          );
        },
      }),
    );
    const assertCurrent = () => {
      if (!live() || lease.context !== turn)
        throw new Error("The result belongs to an inactive turn.");
    };
    // Record the provider's outcome once, independently of result delivery and file handling.
    operationReported = true;
    if (!result.success) {
      // The code only: a message can carry workspace content.
      record("mcp.tool.rejected", "warn", { code: result.error.code });
      assertCurrent();
      return toolError(result.error, provider.errorHint(result.error.code));
    }
    record("mcp.tool.succeeded", "info");
    assertCurrent();
    const file = yield* fileResult(result, folder, turn.turnId);
    assertCurrent();
    if (file) return file;
    const { data } = result;
    const policy = provider.outputPolicy(name);
    const sequence = (outputs.get(name) ?? 0) + 1;
    if (policy === "offload") outputs.set(name, sequence);
    const offloaded =
      policy === "offload"
        ? yield* offloadOutput(folder, turn.turnId, name, sequence, data, provider.pagingFields)
        : undefined;
    assertCurrent();
    if (!offloaded) return jsonResult(data);
    return {
      structuredContent: data,
      content: [{ type: "text", text: JSON.stringify(offloaded) }],
    };
  }).pipe(
    Effect.catchCause((cause) => {
      const error = unwrapNativeError(Cause.squash(cause));
      // Exceptions can contain credentials or workspace content.
      record(operationReported ? "mcp.tool.output-failed" : "mcp.tool.failed", "error", {
        ...diagnosticError(error),
      });
      return Effect.succeed(unavailable);
    }),
  );
}

export const createStartupMcp = Effect.fn("harness.mcp")(function* <Binding>(
  provider: ToolProvider<Binding>,
  options: { leaseTtlMs?: number; log?: McpLog } = {},
) {
  const ttl = options.leaseTtlMs ?? leaseIdleTtlMs;
  const log = diagnosticLog(options.log);
  const leases = new Map<string, LeaseState<Binding>>();
  const valid = (lease: LeaseState<Binding>) =>
    lease.context !== undefined || lease.expires > Date.now();
  const active = new Set<McpServer>();
  const calls = yield* Scope.make();
  const runTool = yield* FiberSet.makeRuntimePromise().pipe(Scope.provide(calls));
  const lock = Semaphore.makeUnsafe(1);
  let closed = false;
  let server: Server | undefined;
  let authority = "";
  const handle: RequestListener = async (request, response) => {
    const addressedToThisServer = request.headers.host === authority;
    const sentByBrowser = request.headers.origin !== undefined;
    if (!addressedToThisServer || sentByBrowser) {
      response.writeHead(403).end();
      return;
    }
    if (request.url !== "/mcp") {
      response.writeHead(404).end();
      return;
    }
    const candidate = /^Bearer ([a-f0-9]{64})$/.exec(request.headers.authorization ?? "")?.[1];
    if (!candidate) {
      response.writeHead(401).end();
      return;
    }
    const token = [...leases.keys()].find(
      (key) =>
        key.length === candidate.length &&
        timingSafeEqual(Buffer.from(key), Buffer.from(candidate)),
    );
    const lease = token ? leases.get(token) : undefined;
    if (!token || !lease || !lease.endpoint.touch()) {
      response.writeHead(401).end();
      return;
    }
    if (request.method !== "POST") {
      response.writeHead(405, { Allow: "POST" }).end();
      return;
    }
    let bytes = 0;
    const chunks: Buffer[] = [];
    let body: unknown;
    try {
      // Consume once before handing the parsed body to the SDK. A data listener
      // here would drain Node's stream while mcp.connect() is awaited.
      for await (const chunk of request) {
        bytes += chunk.length;
        if (bytes > requestMaxBytes) {
          response.writeHead(413).end();
          return;
        }
        chunks.push(chunk);
      }
      body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      response.writeHead(400).end();
      return;
    }
    const { endpoint } = lease;
    const { instructions, ...info } = endpoint.server;
    const mcp = new McpServer(info, { instructions });
    for (const tool of endpoint.tools)
      mcp.registerTool(tool, endpoint.config(tool), (input: JsonObject) =>
        endpoint.call(tool, input),
      );
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    active.add(mcp);
    response.on("close", () => {
      active.delete(mcp);
      void mcp.close();
    });
    try {
      await mcp.connect(transport);
      await transport.handleRequest(request, response, body);
    } catch {
      if (!response.headersSent) response.writeHead(500).end();
      else response.end();
      active.delete(mcp);
      await mcp.close();
    }
  };
  const startHttp = Effect.gen(function* () {
    if (server) return;
    const listener = createServer(handle);
    listener.requestTimeout = requestTimeoutMs;
    listener.headersTimeout = headersTimeoutMs;
    const port = yield* listen(listener, 0, "MCP loopback listener failed");
    authority = `127.0.0.1:${port}`;
    server = listener;
  });
  return {
    issue(options: McpLeaseOptions): McpLease<Binding> {
      let revoked = false;
      let token: string | undefined;
      let discovery = toolDiscovery(provider, options.tools);
      const tools = [...discovery.operations.keys()];
      const live = () => !closed && !revoked && valid(state);
      const state: LeaseState<Binding> = {
        options: { ...options, tools },
        expires: Date.now() + ttl,
        outputs: new Map<string, number>(),
        endpoint: {
          server:
            options.agentName && provider.serverFor
              ? provider.serverFor({
                  agentName: options.agentName,
                  organizationId: options.organizationId,
                  organizationName: options.organizationName,
                })
              : provider.server,
          get tools() {
            return [...discovery.publicTools.keys()];
          },
          config(name) {
            const tool = discovery.publicTools.get(name);
            if (!tool) throw new Error("Unknown tool");
            return mcpToolConfig(tool);
          },
          touch() {
            if (!live()) return false;
            state.expires = Date.now() + ttl;
            return true;
          },
          async call(name, input) {
            if (!live()) return unavailable;
            if (!discovery.publicTools.has(name)) {
              const message = state.context && provider.unavailableTool?.(name);
              return message
                ? toolError({ code: "INVALID_INPUT", message }, provider.errorHint("INVALID_INPUT"))
                : unavailable;
            }
            if (!state.context) {
              log("mcp.tool.rejected", {
                level: "warn",
                code: "NO_TURN",
                tool: name,
                turnId: null,
                sessionId: options.sessionId,
                organizationId: options.organizationId,
                agentId: options.agentId,
              });
              return toolError(
                { code: "NO_TURN", message: "No turn is running for this session." },
                provider.errorHint("NO_TURN"),
              );
            }
            try {
              if (name === discovery.search) return jsonResult(discovery.discover(input));
              if (name === discovery.execute) {
                const selected = selectOperation(
                  discovery.operations,
                  input,
                  provider.unavailableTool,
                );
                if (provider.replaySafe?.(selected.name) === false)
                  throw new Error("Call this tool directly, not through execute.");
                return runTool(callTool(state, provider, live, selected.name, selected.input, log));
              }
              return runTool(callTool(state, provider, live, name, input, log));
            } catch (error) {
              return toolError(
                {
                  code: "INVALID_INPUT",
                  message: error instanceof Error ? error.message : "Invalid operation input.",
                },
                provider.errorHint("INVALID_INPUT"),
              );
            }
          },
        },
      };
      return {
        server: provider.server.name,
        http: () =>
          Effect.gen(function* () {
            if (live()) yield* startHttp;
            if (!live())
              return yield* new NativeLifecycleError({ cause: new Error("MCP lease unavailable") });
            if (!token) {
              token = randomBytes(leaseTokenBytes).toString("hex");
              leases.set(token, state);
            }
            return { url: `http://${authority}/mcp`, token };
          }).pipe(Effect.uninterruptible, lock.withPermits(1)),
        organizationId: options.organizationId,
        agentId: options.agentId,
        sessionId: options.sessionId,
        endpoint: state.endpoint,
        bind(context) {
          discovery = toolDiscovery(
            provider,
            tools.filter((name) => provider.available?.(name, context.binding) ?? true),
          );
          state.context = context;
          state.outputs = new Map<string, number>();
        },
        unbind() {
          state.context = undefined;
          state.expires = Date.now() + ttl;
        },
        revoke: () => {
          revoked = true;
          state.context = undefined;
          if (token) leases.delete(token);
        },
      };
    },
    close: Effect.fnUntraced(function* () {
      closed = true;
      leases.clear();
      yield* Scope.close(calls, Exit.void);
      const failures = yield* closeFailures(
        [...active].map((entry) => nativeCall(() => entry.close())),
      );
      yield* lock.withPermits(1)(Effect.suspend(() => (server ? shutdown(server) : Effect.void)));
      const [failure] = failures;
      if (failure) return yield* failure;
    }),
  };
});
