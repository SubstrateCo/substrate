import { HarnessError } from "../../errors.ts";
import { runtimeLimits } from "../../limits.ts";
import { nativeCall, NativeLifecycleError } from "../../native.ts";
import { launch, stopProcess } from "../../process/process.ts";
import type { AcpLaunch, AcpProtocolVersion } from "../api.ts";
import type {
  DriverCall,
  AcpDriverConnection,
  AcpDriverHandlers,
  AcpTransport,
  ProtocolDriver,
} from "../driver.ts";
import type { UsageCommand } from "../quota-fallback.ts";
import { v1Driver } from "../v1/driver.ts";
import { v2Driver } from "../v2/driver.ts";
import {
  diagnosticError,
  diagnosticLog,
  observeConnection,
  updateDiagnosticModel,
  type AcpDiagnosticFields,
  type AcpDiagnosticLog,
} from "./diagnostics.ts";
import { Deferred, Effect, Exit, Result, Scope } from "effect";
import { Readable, Writable } from "node:stream";

export interface AcpProcess {
  transport: AcpTransport;
  exited: Promise<Error>;
  stop(): Promise<void>;
}

type AcpSpawn = (launch: AcpLaunch, cwd: string) => AcpProcess;

export interface AcpConnectDeps {
  log?: AcpDiagnosticLog;
  model?: string;
  spawn?: AcpSpawn;
  usageCommand?: UsageCommand;
  drivers?: ProtocolDriver[];
  cache?: Map<string, AcpProtocolVersion>;
}

export interface AcpConnection {
  connection: AcpDriverConnection;
  log: AcpDiagnosticLog;
}

const { initializeTimeoutMs } = runtimeLimits.acp;
const outputDrainTimeoutMs = 1_000;
const registeredDrivers = new Map<AcpProtocolVersion, ProtocolDriver>([
  [1, v1Driver],
  [2, v2Driver],
]);
const negotiatedVersions = new Map<string, AcpProtocolVersion>();

function spawnAcp(agent: AcpLaunch, cwd: string, log: ReturnType<typeof diagnosticLog>) {
  const child = launch(agent.command, agent.args, cwd, agent.env, { ownedProcessGroup: true });
  log("acp.process.started", { level: "info", pid: child.pid ?? null });
  let stderrBytesSeen = 0;
  child.stderr.on("data", (chunk: Buffer) => {
    stderrBytesSeen += chunk.byteLength;
  });
  child.stderr.resume();
  const exited = Deferred.makeUnsafe<Error>();
  const resolve = (error: Error) => Deferred.doneUnsafe(exited, Effect.succeed(error));
  child.once("error", (error) =>
    resolve(
      new HarnessError("process-spawn", `Cannot start ${agent.harness} ACP.`, { cause: error }),
    ),
  );
  child.once("exit", (code, signal) => {
    log("acp.process.exit", {
      level: "info",
      exitCode: code,
      signal,
      pid: child.pid ?? null,
      stderrBytesSeen,
    });
    resolve(new HarnessError("process-exit", `${agent.harness} ACP exited with code ${code}.`));
  });
  const input = Readable.toWeb(child.stdout);
  return {
    transport: {
      output: Writable.toWeb(child.stdin),
      // SAFETY: piped stdout emits Buffer (a Uint8Array) through a standard Web stream.
      input: input as typeof input & ReadableStream<Uint8Array>,
    },
    exited: Deferred.await(exited),
    stop: () => stopProcess(child),
  };
}

function enabledDrivers(deps: AcpConnectDeps) {
  const drivers = new Map<number, ProtocolDriver>();
  for (const driver of deps.drivers ?? registeredDrivers.values())
    drivers.set(driver.version, driver);
  return drivers;
}

const launchKey = (agent: AcpLaunch) => JSON.stringify([agent.command, agent.args, agent.version]);

/** A driver may ignore cancellation. Stop waiting as well as signalling the SDK. */
export function cancellableCall<A>(
  signal: AbortSignal,
  run: (signal: AbortSignal) => DriverCall<A>,
) {
  if (signal.aborted) return Effect.fail(new NativeLifecycleError({ cause: signal.reason }));
  const cancelled = Effect.callback<never, NativeLifecycleError>((resume) => {
    const abort = () => resume(Effect.fail(new NativeLifecycleError({ cause: signal.reason })));
    if (signal.aborted) return abort();
    signal.addEventListener("abort", abort, { once: true });
    return Effect.sync(() => signal.removeEventListener("abort", abort));
  });
  return Effect.scoped(
    Effect.abortSignal.pipe(
      Effect.flatMap((local) => run(AbortSignal.any([local, signal]))),
      Effect.raceFirst(cancelled),
    ),
  );
}

export function cleanupCall(run: (signal: AbortSignal) => DriverCall<void>) {
  return Effect.abortSignal.pipe(
    Effect.flatMap(run),
    Effect.scoped,
    Effect.timeout(runtimeLimits.acp.closeTimeoutMs),
    Effect.ignore,
    Effect.interruptible,
  );
}

/** The caller owns the successful connection; failed setup closes its scope here. */
export const openAcpResource = Effect.fnUntraced(function* <A>(
  acquire: (
    close: () => Effect.Effect<void>,
  ) => Effect.Effect<A, NativeLifecycleError | HarnessError, Scope.Scope>,
) {
  const scope = yield* Scope.make();
  const close = yield* Effect.cached(Scope.close(scope, Exit.void));
  return yield* acquire(() => close).pipe(
    Scope.provide(scope),
    Effect.onError((cause) => Scope.close(scope, Exit.failCause(cause))),
  );
});

export function connectAcp(
  agent: AcpLaunch,
  cwd: string,
  handlers: AcpDriverHandlers,
  signal: AbortSignal,
  deps: AcpConnectDeps = {},
) {
  return openAcpResource((close) =>
    acquireConnection(agent, cwd, handlers, signal, deps).pipe(
      Effect.map((live) => ({ ...live, close })),
    ),
  );
}

export const acquireConnection = Effect.fnUntraced(function* (
  agent: AcpLaunch,
  cwd: string,
  handlers: AcpDriverHandlers,
  signal: AbortSignal,
  deps: AcpConnectDeps,
) {
  const scope = yield* Effect.scope;
  const context: AcpDiagnosticFields = {
    harness: agent.harness,
    connectionId: crypto.randomUUID(),
  };
  if (deps.model) context.model = deps.model;
  const log = diagnosticLog(deps.log, context);
  const observedHandlers: AcpDriverHandlers = {
    ...handlers,
    diagnostic: (event, fields) => {
      log(event, fields);
      handlers.diagnostic?.(event, fields);
    },
    update(sessionId, update) {
      if (update.type === "config") updateDiagnosticModel(context, update.options);
      handlers.update(sessionId, update);
    },
  };
  const drivers = enabledDrivers(deps);
  const cache = deps.cache ?? negotiatedVersions;
  const spawn = () => {
    if (!deps.spawn) return spawnAcp(agent, cwd, log);
    const child = deps.spawn(agent, cwd);
    return {
      transport: child.transport,
      exited: Effect.promise(() => child.exited),
      stop: () => nativeCall(() => child.stop()),
    };
  };
  const highest = Math.max(...drivers.keys());
  const cached = cache.get(launchKey(agent));
  let version: number = cached && drivers.has(cached) ? cached : highest;
  const tried = new Set<number>();
  const bounded = AbortSignal.any([signal, AbortSignal.timeout(initializeTimeoutMs)]);
  // A call does not narrow, so the catch path still reads the live abort state.
  const timedOut = () => bounded.aborted && !signal.aborted;
  for (;;) {
    if (signal.aborted) return yield* new NativeLifecycleError({ cause: signal.reason });
    if (timedOut())
      return yield* Effect.fail(
        new HarnessError("process-timeout", "ACP initialize timed out.", {
          cause: bounded.reason,
        }),
      );
    tried.add(version);
    const driver = drivers.get(version)!;
    log("acp.connect.started", {
      level: "info",
      protocolVersion: version,
      cached: tried.size === 1 && cached === version,
      attempt: tried.size,
    });
    const attempt = yield* Scope.fork(scope);
    let ready = false;
    const child = yield* Effect.acquireRelease(
      Effect.try({
        try: spawn,
        catch: (cause) => {
          log("acp.connect.failed", { level: "error", ...diagnosticError(cause) });
          return new NativeLifecycleError({ cause });
        },
      }).pipe(
        Effect.flatMap((process) =>
          Effect.cached(process.stop()).pipe(
            Effect.map((stop) => ({ ...process, stop: () => stop })),
          ),
        ),
      ),
      (process) =>
        process.stop().pipe(
          Effect.tapError((error) =>
            Effect.sync(() =>
              log("acp.connect.close-failed", { level: "error", ...diagnosticError(error.cause) }),
            ),
          ),
          Effect.tap(() =>
            Effect.sync(() => {
              if (ready) log("acp.connect.closed", { level: "info" });
            }),
          ),
          Effect.orDie,
        ),
    ).pipe(Scope.provide(attempt));
    const initialized = yield* Effect.result(
      cancellableCall(bounded, (signal) =>
        nativeCall(() => driver.initialize(child.transport, observedHandlers, signal)),
      ).pipe(
        Effect.raceFirst(
          child.exited.pipe(
            Effect.flatMap((cause) => {
              const failed = Effect.fail(new NativeLifecycleError({ cause }));
              // Let the SDK read an initialize reply written just before exit.
              return cause instanceof HarnessError && cause.code === "process-spawn"
                ? failed
                : failed.pipe(Effect.delay(outputDrainTimeoutMs));
            }),
          ),
        ),
      ),
    );
    if (Result.isFailure(initialized)) {
      const error = initialized.failure.cause;
      log("acp.connect.failed", {
        level: "error",
        ...diagnosticError(error),
        timedOut: timedOut(),
      });
      if (timedOut())
        return yield* Effect.fail(
          new HarnessError("process-timeout", "ACP initialize timed out.", {
            cause: error,
          }),
        );
      return yield* initialized.failure;
    }
    const outcome = initialized.success;
    if (outcome.type === "ready") {
      const connection = observeConnection(outcome.connection, log, context);
      yield* Scope.addFinalizer(
        attempt,
        Effect.sync(() => connection.close()),
      );
      ready = true;
      log("acp.connect.ready", {
        level: "info",
        protocolVersion: connection.protocolVersion,
        resume: connection.capabilities.resume,
        replay: connection.capabilities.loadSession,
        steering: connection.capabilities.steering,
        mcpHttp: connection.capabilities.mcp.http,
        mcpStdio: connection.capabilities.mcp.stdio,
        mcpAcp: connection.capabilities.mcp.acp,
        authStatus: connection.capabilities.authStatus,
      });
      yield* child.exited.pipe(
        Effect.tap((error) =>
          Effect.gen(function* () {
            log("acp.process.exited", { level: "error", ...diagnosticError(error) });
            // SDK EOF drains queued frames; an explicit close drops them. Bound inherited pipes.
            yield* Effect.promise(() => connection.closed).pipe(
              Effect.timeoutOrElse({
                duration: outputDrainTimeoutMs,
                orElse: () => Effect.void,
              }),
            );
            connection.close(error);
            yield* child.stop();
          }),
        ),
        Effect.forkIn(attempt),
      );
      cache.set(launchKey(agent), connection.protocolVersion);
      return { connection, log };
    }
    yield* Scope.close(attempt, Exit.void);
    const common = outcome.versions.filter(
      (offered) => drivers.has(offered) && !tried.has(offered),
    );
    if (!common.length) {
      log("acp.connect.failed", {
        level: "error",
        code: "unsupported-capability",
        offeredVersions: outcome.versions.join(","),
        supportedVersions: [...drivers.keys()].join(","),
      });
      return yield* Effect.fail(
        new HarnessError(
          "unsupported-capability",
          `${agent.harness} speaks ACP ${outcome.versions.join(", ") || "an unknown version"}; Substrate speaks ACP ${[...drivers.keys()].join(", ")}.`,
        ),
      );
    }
    const next = Math.max(...common);
    log("acp.protocol.retry", {
      level: "warn",
      protocolVersion: version,
      offeredVersions: outcome.versions.join(","),
      nextVersion: next,
    });
    version = next;
  }
});
