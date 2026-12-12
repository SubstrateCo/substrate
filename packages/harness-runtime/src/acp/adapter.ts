import type {
  AdapterCapabilities,
  TurnInput,
  TurnResult,
  Usage,
} from "@substrate/contracts/harness-runtime";

import { PendingRequests } from "../adapters/requests.ts";
import type { AdapterContext, NativeAdapter, TurnOptions } from "../adapters/types.ts";
import { HarnessError, unsupported } from "../errors.ts";
import type { JsonValue } from "../json.ts";
import { runtimeLimits } from "../limits.ts";
import type { AcpConnectOptions, AcpPeerCapabilities } from "./api.ts";
import { adapterCapabilities } from "./capabilities.ts";
import { AcpClient } from "./client.ts";
import type { AcpConnectDeps } from "./connection/connection.ts";
import { diagnosticError } from "./connection/diagnostics.ts";
import { compareVersions } from "./detect/detect.ts";
import type {
  AcpClientRequest,
  AcpDriverConnection,
  AcpDriverHandlers,
  AcpMcpRegistration,
  AcpMcpServer,
  AcpMcpServerAcp,
  AcpSessionSetup,
  AcpOutput,
} from "./driver.ts";
import { acpToolServer, type AcpToolServer } from "./mcp-provider.ts";
import { AcpTranscript } from "./transcript.ts";
import { setTimeout } from "node:timers/promises";

export interface AcpAdapterDeps extends AcpConnectDeps {
  commandsWaitMs?: number;
  setupTimeoutMs?: number;
}

const { setupTimeoutMs, closeTimeoutMs } = runtimeLimits.acp;

interface LiveTurn {
  mode: TurnOptions["mode"];
  consumed: string[];
  usage?: Usage;
  interrupted: boolean;
}

type EarlyStop = NonNullable<TurnResult["stopReason"]>;

/**
 * ACP stop reasons that end a turn before its work is done
 * (StopReason, dist/v1/unstable/schema/types.gen.d.ts:3187; v2 keeps the names).
 */
const earlyStops: Record<EarlyStop, string> = {
  refusal: "The model provider refused this request.",
  max_tokens: "The model reached its output limit before it finished.",
  max_turn_requests: "The agent reached its request limit before it finished.",
};

const isEarlyStop = (reason: string): reason is EarlyStop => Object.hasOwn(earlyStops, reason);

const pairs = (values: Record<string, string>) =>
  Object.entries(values).map(([name, value]) => ({ name, value }));

/**
 * Substrate's server first, then the agent's connections. A connection over a transport the
 * agent does not advertise is left out with a notice, so the session still opens.
 */
function acpMcpServers(
  context: AdapterContext,
  capabilities: AcpPeerCapabilities["mcp"],
  host?: AcpMcpServerAcp,
): AcpMcpServer[] {
  const servers: AcpMcpServer[] = [];
  if (host) servers.push(host);
  else if (context.lease)
    servers.push({
      type: "http",
      name: context.lease.server,
      url: context.lease.url,
      headers: [{ name: "Authorization", value: `Bearer ${context.lease.token}` }],
    });
  for (const server of context.mcpServers ?? []) {
    if (!capabilities[server.transport]) {
      context.emit(
        {
          type: "error",
          code: "mcp-unsupported",
          message: `${server.name} was left out: this agent does not support ${server.transport.toUpperCase()} MCP servers.`,
        },
        "session",
      );
      continue;
    }
    if (server.transport === "stdio") {
      servers.push({
        type: "stdio",
        name: server.name,
        command: server.command,
        args: server.args,
        env: pairs(server.environment),
      });
      continue;
    }
    servers.push({
      type: server.transport,
      name: server.name,
      url: server.url,
      headers: pairs(server.headers),
    });
  }
  return servers;
}

class AcpAdapter {
  private readonly requests = new PendingRequests();
  private readonly transcript: AcpTranscript;
  readonly client = new AcpClient((update) => this.update(update));
  private turnState: LiveTurn | undefined;
  private compacting = false;
  private readonly compactions = new Set<string>();
  private contextUsage: Usage | undefined;
  private closed = false;
  private tools: { server: AcpToolServer; registration: AcpMcpRegistration } | undefined;
  private disconnecting: Promise<void> | undefined;

  constructor(private readonly context: AdapterContext) {
    this.transcript = new AcpTranscript(context, () => this.scope());
  }

  readonly handlers: Omit<AcpDriverHandlers, "update"> = {
    authStatus: () => this.context.authChanged?.(),
    request: (request, signal) => this.request(request, signal),
  };

  private get connection(): AcpDriverConnection {
    return this.client.connection;
  }

  private scope() {
    return this.turnState ? "turn" : "session";
  }

  private flush() {
    this.transcript.flush();
  }

  private update(update: AcpOutput) {
    if (this.closed) return;
    if (update.type === "usage") {
      this.contextUsage = { contextUsed: update.used, contextWindow: update.size };
      if (this.turnState) this.turnState.usage = this.contextUsage;
    }
    // ACP CompactionUpdate: v1 types.gen.d.ts:3907; v2:5199. IDs can overlap.
    if (update.type === "compaction") {
      if (update.status === "in_progress") this.compactions.add(update.compactionId);
      else if (["completed", "failed", "cancelled"].includes(update.status))
        this.compactions.delete(update.compactionId);
    }
    this.transcript.update(update);
  }

  private async request<R>(request: AcpClientRequest<R>, signal: AbortSignal): Promise<R> {
    if (this.closed) return request.cancelled();
    const interactive = this.turnState?.mode === "interactive" && !this.context.isolation;
    if (!this.client.owns(request.sessionId) || !interactive) return request.deny();
    this.flush();
    let requestId: string | undefined;
    try {
      return await this.requests.request(
        (id) => {
          requestId = id;
          this.context.emit(
            { type: "request.opened", kind: request.kind, requestId: id, data: request.data },
            "turn",
          );
        },
        (response) => request.parse(response),
        signal,
      );
    } catch {
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- disconnect() sets closed while the request waits; the narrowing from the early return is stale.
      if (requestId && !this.closed)
        this.context.emit({ type: "request.closed", requestId }, this.scope());
      return request.cancelled();
    }
  }

  async setup(options: AcpConnectOptions, deps: AcpAdapterDeps) {
    const connection = this.connection;
    const capabilities = connection.capabilities;
    const { context } = options;
    const endpoint = context.lease?.endpoint;
    if (endpoint && capabilities.mcp.acp && connection.provideMcpServer) {
      const server = acpToolServer(endpoint);
      this.tools = {
        server,
        registration: connection.provideMcpServer(endpoint.server.name, server.handler),
      };
    }
    if (!this.tools && context.lease && !capabilities.mcp.http)
      unsupported(`Installed ${options.launch.harness} does not advertise ACP HTTP MCP support.`);
    const mcpServers = acpMcpServers(
      context,
      capabilities.mcp,
      this.tools?.registration.declaration,
    );
    const setup: AcpSessionSetup = { cwd: context.directory, mcpServers };
    // Bundled claude-agent-acp dist/v1/acp-agent.js:7537,7645,7683 and
    // dist/v2/agent.js:927,956 pass these options through to the SDK.
    // claude-agent-sdk/sdk.d.ts:1780,1817,2464,2513; Claude Code 2.1.337 --help.
    if (context.isolation) {
      setup.meta = {
        claudeCode: {
          options: {
            tools: [],
            settingSources: [],
            strictMcpConfig: true,
            allowDangerouslySkipPermissions: false,
            env: { ENABLE_TOOL_SEARCH: "false" },
            allowedTools: context.lease ? [`mcp__${context.lease.server}`] : [],
            settings: { autoMemoryEnabled: false, disableAllHooks: true },
            persistSession: false,
            extraArgs: { restricted: null, "disable-slash-commands": null },
          },
        },
      };
    }
    if (context.managedDirectory) {
      if (!capabilities.additionalDirectories)
        unsupported(`Installed ${options.launch.harness} cannot work in another folder.`);
      setup.additionalDirectories = [context.managedDirectory];
    }
    if (options.prefixChannel === "systemPrompt") {
      if (!capabilities.systemPrompt.append)
        unsupported(`Installed ${options.launch.harness} does not accept an ACP system prompt.`);
      if (options.prefix) setup.systemPrompt = options.prefix;
    }
    await this.client.openSession({
      setup,
      resumeId: options.resumeId,
      model: context.model,
      commandsWaitMs: deps.commandsWaitMs,
    });
    void connection.closed.then(() => this.lost());
  }

  async releaseTools() {
    const tools = this.tools;
    this.tools = undefined;
    if (!tools) return;
    // dispose waits for active requests to settle, and an agent such as Claude Code holds a
    // subscriptions/listen stream open until the server closes. Close the server alongside it
    // so the stream ends, and bound both so teardown never blocks the session's close.
    const deadline = new AbortController();
    const cleanup = Promise.allSettled([tools.server.close(), tools.registration.dispose()]).then(
      (results) => {
        for (const [index, result] of results.entries()) {
          const fields = { resource: index === 0 ? "mcp-server" : "mcp-registration" };
          if (result.status === "rejected")
            this.client.log("acp.cleanup.failed", {
              ...fields,
              level: "warn",
              ...diagnosticError(result.reason),
            });
          else this.client.log("acp.cleanup.completed", { ...fields, level: "info" });
        }
      },
    );
    try {
      await Promise.race([
        cleanup,
        setTimeout(closeTimeoutMs, undefined, { signal: deadline.signal }).then(() =>
          this.client.log("acp.cleanup.timeout", {
            level: "warn",
            resource: "mcp",
            deadlineMs: closeTimeoutMs,
          }),
        ),
      ]);
    } finally {
      deadline.abort();
    }
  }

  private lost() {
    if (this.closed) return;
    this.closed = true;
    this.requests.cancel();
    void this.releaseTools();
    this.context.emit(
      { type: "error", code: "disconnected", message: "The ACP agent connection ended." },
      "session",
    );
  }

  private async turn(input: TurnInput, options: TurnOptions): Promise<TurnResult> {
    if (this.closed) throw new HarnessError("disconnected", "The ACP agent connection ended.");
    if (this.turnState || this.compacting || this.compactions.size)
      throw new HarnessError("turn-active", "A turn is already running.");
    const turn: LiveTurn = {
      mode: options.mode,
      consumed: [...input.inputIds],
      interrupted: false,
      usage: this.contextUsage,
    };
    this.turnState = turn;
    try {
      const response = await this.connection.prompt(this.client.sessionId, input.text);
      this.flush();
      const stopReason = response.stopReason;
      const result: TurnResult = isEarlyStop(stopReason)
        ? {
            status: "failed",
            stopReason,
            error: earlyStops[stopReason],
            consumedInputIds: turn.consumed,
          }
        : {
            status: stopReason === "cancelled" ? "interrupted" : "completed",
            consumedInputIds: turn.consumed,
          };
      const usage = { ...response.usage, ...turn.usage };
      if (Object.keys(usage).length) result.usage = usage;
      return result;
    } catch (error) {
      this.flush();
      if (turn.interrupted) return { status: "interrupted", consumedInputIds: turn.consumed };
      return {
        status: "failed",
        error: error instanceof Error ? error.message : "ACP turn failed.",
      };
    } finally {
      this.turnState = undefined;
      this.requests.cancel();
    }
  }

  private async steer(input: { inputId: string; text: string }) {
    const turn = this.turnState;
    if (!turn) throw new HarnessError("turn-not-live", "No turn is running.");
    const outcome = await this.connection.steer(this.client.sessionId, input.text);
    if (outcome === "promptRequired")
      throw new HarnessError("turn-not-live", "The turn ended before the input arrived.");
    if (outcome !== "injected")
      throw new HarnessError("native-request", `Steering returned ${outcome}.`);
    if (this.turnState !== turn)
      throw new HarnessError(
        "native-request",
        "The turn ended before the agent confirmed the input.",
      );
    turn.consumed.push(input.inputId);
    this.context.emit({ type: "input.consumed", inputId: input.inputId }, "turn");
  }

  private async compact() {
    if (!this.client.commands.has("compact"))
      throw new HarnessError("compact-unsupported", "This agent lists no compact command.");
    if (this.turnState || this.compacting || this.compactions.size)
      throw new HarnessError("turn-active", "Compact between turns.");
    this.compacting = true;
    try {
      await this.connection.prompt(this.client.sessionId, "/compact");
      this.flush();
    } finally {
      this.compacting = false;
    }
  }

  private async interrupt() {
    this.requests.cancel();
    const turn = this.turnState;
    if (turn) {
      turn.interrupted = true;
      await this.connection.cancel(this.client.sessionId);
    }
    return {};
  }

  private respond(requestId: string, response: JsonValue | undefined) {
    this.requests.respond(requestId, response);
  }

  private disconnect() {
    this.disconnecting ??= this.close();
    return this.disconnecting;
  }

  private async close() {
    this.closed = true;
    this.requests.cancel();
    try {
      await this.releaseTools();
    } finally {
      await this.client.close();
    }
  }

  adapter(): NativeAdapter {
    const connection = this.connection;
    const commands = this.client.commands;
    const adapter: NativeAdapter = {
      isolation: this.context.isolation,
      get capabilities(): AdapterCapabilities {
        return adapterCapabilities(connection.capabilities, commands);
      },
      nativeSessionId: this.client.sessionId,
      turn: (input, options) => this.turn(input, options),
      compact: () => this.compact(),
      interrupt: () => this.interrupt(),
      respond: async (requestId, response) => this.respond(requestId, response),
      disconnect: () => this.disconnect(),
      closed: connection.closed,
    };
    if (connection.capabilities.steering !== "none") adapter.steer = (input) => this.steer(input);
    return adapter;
  }
}

export async function createAcpAdapter(
  options: AcpConnectOptions,
  deps: AcpAdapterDeps = {},
): Promise<NativeAdapter> {
  if (
    options.context.isolation &&
    (options.launch.harness !== "claude" ||
      compareVersions(options.launch.version, "2.1.337") < 0 ||
      options.context.managedDirectory ||
      options.context.mcpServers?.length ||
      options.resumeId)
  )
    unsupported("Installed harness cannot isolate native tools.");
  const session = new AcpAdapter(options.context);
  const setupSignal = AbortSignal.timeout(deps.setupTimeoutMs ?? setupTimeoutMs);
  try {
    await session.client.connect(
      options.launchEnvironment
        ? { ...options.launch, env: { ...options.launch.env, ...options.launchEnvironment } }
        : options.launch,
      options.context.directory,
      session.handlers,
      setupSignal,
      { log: options.log, model: options.context.model, ...deps },
    );
  } catch (error) {
    if (setupSignal.aborted)
      throw new HarnessError("process-timeout", "ACP initialize timed out.", { cause: error });
    throw error;
  }
  try {
    await session.setup(options, deps);
  } catch (error) {
    await session.releaseTools();
    await session.client.close();
    throw error;
  }
  return session.adapter();
}
