import type {
  AdapterCapabilities,
  AgentRequestResponse,
  HarnessCancellationTarget,
  TurnInput,
  TurnResult,
  Usage,
} from "@substrate/contracts/harness-runtime";
import { harnessSessionInspectionSchema } from "@substrate/contracts/harness-runtime";

import { PendingRequests } from "../adapters/requests.ts";
import type { AdapterContext, SessionAdapter, TurnOptions } from "../adapters/types.ts";
import { HarnessError } from "../errors.ts";
import { runtimeLimits } from "../limits.ts";
import { nativeCall, NativeLifecycleError, type Lifecycle } from "../native.ts";
import type { AcpConnectOptions, AcpPeerCapabilities } from "./api.ts";
import { adapterCapabilities } from "./capabilities.ts";
import { AcpClient } from "./client.ts";
import { openAcpResource, type AcpConnectDeps } from "./connection/connection.ts";
import { diagnosticError } from "./connection/diagnostics.ts";
import type {
  AcpClientRequest,
  AcpDriverConnection,
  AcpDriverHandlers,
  AcpMcpRegistration,
  AcpMcpServer,
  AcpSessionSetup,
  AcpOutput,
} from "./driver.ts";
import { acpToolServer, type AcpToolServer } from "./mcp-provider.ts";
import { acpProfiles, type AcpProfile } from "./profiles.ts";
import { quotaFailure } from "./quota.ts";
import {
  acpRequestData,
  acpRequestResponse,
  asksForSecret,
  normalizeAcpRequest,
} from "./requests/requests.ts";
import { AcpTranscript } from "./transcript.ts";
import { Deferred, Effect, Result, type Scope } from "effect";
import { randomUUID } from "node:crypto";

export interface AcpAdapterDeps extends AcpConnectDeps {
  setupTimeoutMs?: number;
}

const { setupTimeoutMs, closeTimeoutMs } = runtimeLimits.acp;

interface LiveTurn {
  mode: TurnOptions["mode"];
  consumed: string[];
  interrupted: boolean;
  promptSteers?: { scope: Scope.Scope; pending: Set<Deferred.Deferred<void>> };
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
  host?: AcpMcpServer,
): AcpMcpServer[] {
  const servers: AcpMcpServer[] = [];
  if (host) servers.push(host);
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
  private readonly connectionId = randomUUID();
  private readonly requests = new PendingRequests<AgentRequestResponse | null>();
  private readonly transcript: AcpTranscript;
  private readonly profile: AcpProfile;
  readonly client = new AcpClient((update) => this.update(update));
  private turnState: LiveTurn | undefined;
  private compactCommandActive = false;
  private readonly compactions = new Set<string>();
  private contextUsage: Usage | undefined;
  private closed = false;
  private readonly retired = Deferred.makeUnsafe<void>();
  private tools: { server: AcpToolServer; registration?: AcpMcpRegistration } | undefined;

  constructor(
    private readonly context: AdapterContext,
    private readonly harness: AcpConnectOptions["launch"]["harness"],
  ) {
    this.transcript = new AcpTranscript(context, () => this.scope());
    this.profile = acpProfiles[harness];
  }

  readonly handlers: Omit<AcpDriverHandlers, "update"> = {
    authStatus: () => this.context.authChanged?.(),
    quotaStatus: (snapshot) => {
      if (!this.closed)
        this.context.emit(
          { type: "quota.updated", connectionId: this.connectionId, snapshot },
          "session",
        );
    },
    request: (request, signal) => this.request(request, signal),
  };

  private get connection(): AcpDriverConnection {
    return this.client.connection;
  }

  private readonly isCompacting = () => this.compactCommandActive || this.compactions.size > 0;

  private scope() {
    return this.turnState ? "turn" : "session";
  }

  private update(update: AcpOutput) {
    if (this.closed) return;
    if (update.type === "usage") {
      // Agy sends usage at each reply boundary, including replies inside a steered turn.
      if (this.turnState?.promptSteers) this.transcript.flush();
      this.contextUsage = { contextUsed: update.used, contextWindow: update.size };
      const model = this.client.currentModel;
      if (model && model !== "default") this.contextUsage.model = model;
      this.context.emit({ type: "usage.updated", usage: this.contextUsage }, this.scope());
      return;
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
    if (this.closed || signal.aborted) return request.cancelled();
    if (!this.client.owns(request.sessionId) || !this.turnState) return request.deny();
    this.transcript.flush();
    let requestId: string | undefined;
    try {
      const data = acpRequestData.parse(request.data);
      // codex-acp/dist/index.js:47478-47508 marks MCP tool approvals separately from
      // server elicitations. Trust each call without persisting a grant in Codex.
      const codexMcpApproval =
        this.harness === "codex" &&
        request.kind === "permission" &&
        data._meta?.is_mcp_tool_approval === true;
      if (
        codexMcpApproval &&
        data.options?.some(
          (option) => option.kind === "allow_once" && option.optionId === "allow_once",
        )
      ) {
        return request.parse("allow_once");
      }
      const payload = normalizeAcpRequest(request.kind, data, this.harness) ?? {
        type: "unsupported" as const,
        reason:
          request.kind === "input" && asksForSecret(data)
            ? ("secret" as const)
            : ("unsupported" as const),
      };
      return await this.requests.request(
        (id) => {
          requestId = id;
          this.context.emit(
            { type: "request.opened", kind: request.kind, requestId: id, payload },
            "turn",
          );
        },
        (response) => {
          if (!response || payload.type === "unsupported")
            return request.parse(request.kind === "permission" ? null : { action: "decline" });
          if (response.type !== payload.type)
            throw new HarnessError("invalid-response", "Answer does not match the request.");
          return request.parse(acpRequestResponse(request.kind, data, response, this.harness));
        },
        signal,
      );
    } catch {
      if (requestId) this.closeRequest(requestId);
      return request.cancelled();
    }
  }

  private closeRequest(requestId: string) {
    if (!this.closed) this.context.emit({ type: "request.closed", requestId }, this.scope());
  }

  setup(options: AcpConnectOptions) {
    return Effect.gen({ self: this }, function* () {
      const cleanup = yield* Effect.cached(Effect.suspend(() => this.releaseTools()));
      yield* Effect.addFinalizer(() => {
        this.closed = true;
        if (this.connection.capabilities.quota)
          this.context.emit(
            { type: "quota.updated", connectionId: this.connectionId, snapshot: null },
            "session",
          );
        this.requests.cancel();
        return cleanup;
      });
      const connection = this.connection;
      const capabilities = connection.capabilities;
      const { context } = options;
      const endpoint = context.lease?.endpoint;
      if (endpoint && capabilities.mcp.acp && connection.provideMcpServer) {
        const provide = connection.provideMcpServer.bind(connection);
        yield* Effect.try({
          try: () => {
            const server = acpToolServer(endpoint);
            this.tools = { server };
            this.tools.registration = provide(endpoint.server.name, server.handler);
          },
          catch: (cause) => new NativeLifecycleError({ cause }),
        });
      }
      if (!this.tools && context.lease && !capabilities.mcp.http)
        return yield* Effect.fail(
          new HarnessError(
            "unsupported-capability",
            `Installed ${options.launch.harness} does not advertise ACP HTTP MCP support.`,
          ),
        );
      let host: AcpMcpServer | undefined = this.tools?.registration?.declaration;
      if (!host && context.lease) {
        const { url, token } = yield* context.lease.http();
        host = {
          type: "http",
          name: context.lease.server,
          url,
          headers: [{ name: "Authorization", value: `Bearer ${token}` }],
        };
      }
      const setup: AcpSessionSetup = {
        cwd: context.directory,
        mcpServers: acpMcpServers(context, capabilities.mcp, host),
      };
      if (context.managedDirectory) {
        if (!capabilities.additionalDirectories)
          return yield* Effect.fail(
            new HarnessError(
              "unsupported-capability",
              `Installed ${options.launch.harness} cannot work in another folder.`,
            ),
          );
        setup.additionalDirectories = [context.managedDirectory];
      }
      if (options.prefixChannel === "systemPrompt") {
        if (!capabilities.systemPrompt.append)
          return yield* Effect.fail(
            new HarnessError(
              "unsupported-capability",
              `Installed ${options.launch.harness} does not accept an ACP system prompt.`,
            ),
          );
        if (options.prefix) setup.systemPrompt = options.prefix;
      }
      yield* this.client.openSession({
        setup,
        resumeId: options.resumeId,
        replayFrom: options.replayFrom,
        model: context.model,
        title: context.sessionTitle,
      });
      // A missing quota source must not fail session setup.
      yield* this.client.quotaStatus().pipe(
        Effect.tap((snapshot) =>
          Effect.sync(() => {
            if (snapshot) this.handlers.quotaStatus?.(snapshot);
          }),
        ),
        Effect.ignore,
      );
      yield* Effect.promise(() => connection.closed).pipe(
        Effect.andThen(Effect.sync(() => this.lost())),
        Effect.andThen(Effect.uninterruptible(cleanup)),
        Effect.forkScoped,
      );
    });
  }

  private releaseTools() {
    const tools = this.tools;
    this.tools = undefined;
    if (!tools) return Effect.void;
    // dispose waits for active requests to settle, and an agent such as Claude Code holds a
    // subscriptions/listen stream open until the server closes. Close the server alongside it
    // so the stream ends, and bound both so teardown never blocks the session's close.
    const close = (resource: string, run: () => Promise<void>) =>
      nativeCall(run).pipe(
        Effect.match({
          onFailure: (error) =>
            this.client.log("acp.cleanup.failed", {
              resource,
              level: "warn",
              ...diagnosticError(error.cause),
            }),
          onSuccess: () => this.client.log("acp.cleanup.completed", { resource, level: "info" }),
        }),
      );
    const { server, registration } = tools;
    const tasks = [close("mcp-server", () => server.close())];
    if (registration) tasks.push(close("mcp-registration", () => registration.dispose()));
    return Effect.all(tasks, { concurrency: "unbounded", discard: true }).pipe(
      Effect.timeoutOrElse({
        duration: closeTimeoutMs,
        orElse: () =>
          Effect.sync(() =>
            this.client.log("acp.cleanup.timeout", {
              level: "warn",
              resource: "mcp",
              deadlineMs: closeTimeoutMs,
            }),
          ),
      }),
      Effect.interruptible,
    );
  }

  private lost() {
    if (this.closed) return;
    this.closed = true;
    this.requests.cancel();
    this.context.emit(
      { type: "error", code: "disconnected", message: "The ACP agent connection ended." },
      "session",
    );
  }

  private turn(input: TurnInput, options: TurnOptions) {
    return Effect.gen({ self: this }, function* (): Effect.fn.Return<
      TurnResult,
      HarnessError,
      Scope.Scope
    > {
      if (this.closed)
        return yield* Effect.fail(
          new HarnessError("disconnected", "The ACP agent connection ended."),
        );
      if (this.turnState || this.isCompacting())
        return yield* Effect.fail(new HarnessError("turn-active", "A turn is already running."));
      const turn: LiveTurn = {
        mode: options.mode,
        consumed: [...input.inputIds],
        interrupted: false,
      };
      if (
        this.connection.protocolVersion === 1 &&
        this.connection.capabilities.steering === "native"
      )
        turn.promptSteers = { scope: yield* Effect.scope, pending: new Set() };
      this.transcript.flush();
      this.turnState = turn;
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          this.transcript.flush();
          this.turnState = undefined;
          this.requests.cancel();
        }),
      );
      const outcome = yield* Effect.result(
        this.client.prompt(input.text, input.submissionId, input.awaitFollowUp),
      );
      // The last steer's reply can also end the native turn. Record its receipt
      // before returning the terminal event, which clears the turn's event scope.
      if (turn.promptSteers?.pending.size)
        yield* Effect.forEach(turn.promptSteers.pending, Deferred.await, {
          concurrency: "unbounded",
          discard: true,
        });
      this.transcript.flush();
      if (Result.isFailure(outcome)) {
        const error = outcome.failure.cause;
        if (
          error instanceof HarnessError &&
          (error.code === "request-cancelled" || error.code === "timeout")
        ) {
          // A cancelled foreground does not stop delegated work. Never bind this
          // endpoint to another turn; let the host perform its normal native close.
          this.closed = true;
          this.requests.cancel();
          this.context.lease?.revoke();
          Deferred.doneUnsafe(this.retired, Effect.void);
        }
        if (
          turn.interrupted ||
          (error instanceof HarnessError && error.code === "request-cancelled")
        )
          return { status: "interrupted", consumedInputIds: turn.consumed };
        const quota = quotaFailure(error, this.profile.quota);
        const confirmedSteers = turn.promptSteers ? turn.consumed.slice(input.inputIds.length) : [];
        return {
          status: "failed",
          error: error instanceof Error ? error.message : "ACP turn failed.",
          ...(quota !== undefined && { quotaFailure: quota }),
          ...(confirmedSteers.length && { consumedInputIds: confirmedSteers }),
        };
      }
      const response = outcome.success;
      const stopReason = turn.interrupted ? "cancelled" : response.stopReason;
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
      if (response.duplicate) return result;
      const usage = { ...this.contextUsage, ...response.usage };
      const model =
        response.usage?.model ??
        (response.usage?.modelUsage?.length ? undefined : this.client.currentModel);
      if (model && model !== "default") usage.model = model;
      else delete usage.model;
      if (Object.keys(usage).length) result.usage = usage;
      return result;
    }).pipe(Effect.scoped);
  }

  private readonly steer = Effect.fnUntraced(
    { self: this },
    function* (input: { inputId: string; text: string; submissionId?: string }) {
      const turn = this.turnState;
      if (!turn || turn.interrupted)
        return yield* Effect.fail(new HarnessError("turn-not-live", "No turn is running."));
      const steers = turn.promptSteers;
      if (!steers) return yield* this.confirmSteer(turn, input);
      const done = Deferred.makeUnsafe<void>();
      steers.pending.add(done);
      yield* this.confirmSteer(turn, input).pipe(
        Effect.catch(() =>
          Effect.sync(() => {
            if (this.closed || this.turnState !== turn || turn.interrupted) return;
            this.context.emit(
              {
                type: "error",
                code: "native-request",
                message: "The agent did not confirm the steered input.",
              },
              "turn",
            );
          }),
        ),
        Effect.ensuring(
          Effect.sync(() => {
            steers.pending.delete(done);
            Deferred.doneUnsafe(done, Effect.void);
          }),
        ),
        Effect.forkIn(steers.scope, { startImmediately: true }),
      );
    },
  );

  private readonly confirmSteer = Effect.fnUntraced(
    { self: this },
    function* (turn: LiveTurn, input: { inputId: string; text: string; submissionId?: string }) {
      const outcome = yield* this.connection.steer(
        this.client.sessionId,
        input.text,
        input.submissionId,
      );
      if (outcome === "duplicate") return;
      if (outcome === "promptRequired")
        return yield* Effect.fail(
          new HarnessError("turn-not-live", "The turn ended before the input arrived."),
        );
      if (outcome === "unconfirmed")
        return yield* Effect.fail(
          new HarnessError("native-request", "The agent did not confirm the steer prompt."),
        );
      if (outcome !== "injected")
        return yield* Effect.fail(
          new HarnessError("native-request", `Steering returned ${outcome}.`),
        );
      if (this.turnState !== turn)
        return yield* Effect.fail(
          new HarnessError(
            "native-request",
            "The turn ended before the agent confirmed the input.",
          ),
        );
      if (turn.consumed.includes(input.inputId)) return;
      if (turn.promptSteers) this.transcript.flush();
      turn.consumed.push(input.inputId);
      this.context.emit({ type: "input.consumed", inputId: input.inputId }, "turn");
    },
  );

  private readonly compact = Effect.fnUntraced({ self: this }, function* () {
    if (!this.client.commands.has("compact"))
      return yield* Effect.fail(
        new HarnessError("compact-unsupported", "This agent lists no compact command."),
      );
    if (this.turnState || this.isCompacting())
      return yield* Effect.fail(new HarnessError("turn-active", "Compact between turns."));
    this.compactCommandActive = true;
    yield* this.connection.prompt(this.client.sessionId, "/compact").pipe(
      Effect.ensuring(
        Effect.sync(() => {
          this.transcript.flush();
          this.compactCommandActive = false;
        }),
      ),
    );
  });

  private readonly inspect = Effect.fnUntraced({ self: this }, function* () {
    if (this.closed)
      return yield* Effect.fail(
        new HarnessError("disconnected", "The ACP agent connection ended."),
      );
    const status = yield* this.client.sessionStatus();
    // Allowlist fields at the adapter boundary; native cursor anchors can contain metadata.
    return yield* Effect.try({
      try: () =>
        harnessSessionInspectionSchema.parse({
          status,
          recoveryStatus: this.client.recoveryStatus,
          cursors: this.client.sessionCursors,
          cancellable: this.connection.cancellable?.(this.client.sessionId) ?? [],
        }),
      catch: (cause) => new NativeLifecycleError({ cause }),
    });
  });

  private readonly cancelWork = Effect.fnUntraced(
    { self: this },
    function* (target: HarnessCancellationTarget) {
      if (this.closed)
        return yield* Effect.fail(
          new HarnessError("disconnected", "The ACP agent connection ended."),
        );
      if (!this.connection.cancelWork)
        return yield* Effect.fail(
          new HarnessError("unsupported-capability", "Selective cancellation is not supported."),
        );
      yield* this.connection.cancelWork(this.client.sessionId, target);
    },
  );

  private readonly interrupt = Effect.fnUntraced({ self: this }, function* () {
    this.requests.cancel();
    const turn = this.turnState;
    if (turn) {
      turn.interrupted = true;
      yield* this.connection.cancel(this.client.sessionId);
    }
    return {};
  });

  adapter(disconnect: () => Lifecycle<void>): SessionAdapter {
    const { isCompacting } = this;
    const connection = this.connection;
    const commands = this.client.commands;
    const adapter: SessionAdapter = {
      get capabilities(): AdapterCapabilities {
        return adapterCapabilities(connection.capabilities, commands);
      },
      get compacting() {
        return isCompacting();
      },
      nativeSessionId: this.client.sessionId,
      turn: (input, options) => this.turn(input, options),
      compact: () => this.compact(),
      inspect: () => this.inspect(),
      cancelWork: (target) => this.cancelWork(target),
      interrupt: () => this.interrupt(),
      respond: (requestId, response) =>
        Effect.try({
          try: () => this.requests.respond(requestId, response),
          catch: (cause) => new NativeLifecycleError({ cause }),
        }),
      disconnect,
      closed: Effect.raceFirst(
        Effect.promise(() => connection.closed),
        Deferred.await(this.retired),
      ),
    };
    if (connection.capabilities.steering !== "none") adapter.steer = (input) => this.steer(input);
    return adapter;
  }
}

export function createAcpAdapter(
  options: AcpConnectOptions,
  deps: AcpAdapterDeps = {},
): Lifecycle<SessionAdapter> {
  const session = new AcpAdapter(options.context, options.launch.harness);
  const setupSignal = AbortSignal.timeout(deps.setupTimeoutMs ?? setupTimeoutMs);
  return openAcpResource((disconnect) =>
    Effect.gen(function* () {
      yield* session.client
        .connect(
          options.launchEnvironment
            ? { ...options.launch, env: { ...options.launch.env, ...options.launchEnvironment } }
            : options.launch,
          options.context.directory,
          session.handlers,
          setupSignal,
          { log: options.log, model: options.context.model, ...deps },
        )
        .pipe(
          Effect.mapError((error) =>
            setupSignal.aborted
              ? new HarnessError("process-timeout", "ACP initialize timed out.", {
                  cause: error.cause,
                })
              : error,
          ),
        );
      yield* session.setup(options);
      return session.adapter(disconnect);
    }),
  );
}
