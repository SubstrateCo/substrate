import { HarnessError } from "../../errors.ts";
import { runtimeLimits } from "../../limits.ts";
import { launch, stopProcess } from "../../process/process.ts";
import type { AcpLaunch, AcpProtocolVersion } from "../api.ts";
import type {
  AcpDriverConnection,
  AcpDriverHandlers,
  AcpInitializeOutcome,
  AcpTransport,
  ProtocolDriver,
} from "../driver.ts";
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
import { Readable, Writable } from "node:stream";

export interface AcpProcess {
  transport: AcpTransport;
  exited: Promise<Error>;
  stop(): Promise<void>;
}

type AcpSpawn = (launch: AcpLaunch, cwd: string) => AcpProcess | Promise<AcpProcess>;

export interface AcpConnectDeps {
  log?: AcpDiagnosticLog;
  model?: string;
  spawn?: AcpSpawn;
  drivers?: ProtocolDriver[];
  cache?: Map<string, AcpProtocolVersion>;
}

export interface AcpLiveConnection {
  connection: AcpDriverConnection;
  log: AcpDiagnosticLog;
  close(): Promise<void>;
}

const { initializeTimeoutMs } = runtimeLimits.acp;
const registeredDrivers = new Map<AcpProtocolVersion, ProtocolDriver>([
  [1, v1Driver],
  [2, v2Driver],
]);
const negotiatedVersions = new Map<string, AcpProtocolVersion>();

function spawnAcp(
  agent: AcpLaunch,
  cwd: string,
  log: ReturnType<typeof diagnosticLog>,
): AcpProcess {
  const child = launch(agent.command, agent.args, cwd, agent.env);
  log("acp.process.started", { level: "info", pid: child.pid ?? null });
  let stderrBytesSeen = 0;
  child.stderr.on("data", (chunk: Buffer) => {
    stderrBytesSeen += chunk.byteLength;
  });
  child.stderr.resume();
  const exited = new Promise<Error>((resolve) => {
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
  });
  return {
    // SAFETY: piped Node stdout emits Buffer (a Uint8Array); Node and DOM stream types differ only in ambient declarations here.
    transport: {
      output: Writable.toWeb(child.stdin),
      input: Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>,
    },
    exited,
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

export async function connectAcp(
  agent: AcpLaunch,
  cwd: string,
  handlers: AcpDriverHandlers,
  signal: AbortSignal,
  deps: AcpConnectDeps = {},
): Promise<AcpLiveConnection> {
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
  const spawn = deps.spawn ?? ((agent, cwd) => spawnAcp(agent, cwd, log));
  const highest = Math.max(...drivers.keys());
  const cached = cache.get(launchKey(agent));
  let version: number = cached && drivers.has(cached) ? cached : highest;
  const tried = new Set<number>();
  const bounded = AbortSignal.any([signal, AbortSignal.timeout(initializeTimeoutMs)]);
  // A call does not narrow, so the catch path still reads the live abort state.
  const timedOut = () => bounded.aborted;
  for (;;) {
    signal.throwIfAborted();
    if (timedOut())
      throw new HarnessError("process-timeout", "ACP initialize timed out.", {
        cause: bounded.reason,
      });
    tried.add(version);
    const driver = drivers.get(version)!;
    log("acp.connect.started", {
      level: "info",
      protocolVersion: version,
      cached: tried.size === 1 && cached === version,
      attempt: tried.size,
    });
    let child: AcpProcess;
    try {
      child = await spawn(agent, cwd);
      if (bounded.aborted) {
        await child.stop();
        bounded.throwIfAborted();
      }
    } catch (error) {
      log("acp.connect.failed", { level: "error", ...diagnosticError(error) });
      throw error;
    }
    let outcome: AcpInitializeOutcome;
    try {
      outcome = await Promise.race([
        driver.initialize(child.transport, observedHandlers, bounded),
        child.exited.then((error) => Promise.reject(error)),
      ]);
    } catch (error) {
      log("acp.connect.failed", {
        level: "error",
        ...diagnosticError(error),
        timedOut: bounded.aborted && !signal.aborted,
      });
      await child.stop();
      if (bounded.aborted && !signal.aborted)
        throw new HarnessError("process-timeout", "ACP initialize timed out.", { cause: error });
      throw error;
    }
    if (outcome.type === "ready") {
      const connection = observeConnection(outcome.connection, log, context);
      let closing = false;
      let closed: Promise<void> | undefined;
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
      void child.exited.then((error) => {
        if (!closing) log("acp.process.exited", { level: "error", ...diagnosticError(error) });
        connection.close(error);
      });
      cache.set(launchKey(agent), connection.protocolVersion);
      return {
        connection,
        log,
        close: () => {
          if (closed) return closed;
          closing = true;
          closed = (async () => {
            try {
              try {
                await child.stop();
              } finally {
                connection.close();
              }
            } catch (error) {
              log("acp.connect.close-failed", { level: "error", ...diagnosticError(error) });
              throw error;
            }
            log("acp.connect.closed", { level: "info" });
          })();
          return closed;
        },
      };
    }
    await child.stop();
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
      throw new HarnessError(
        "unsupported-capability",
        `${agent.harness} speaks ACP ${outcome.versions.join(", ") || "an unknown version"}; Substrate speaks ACP ${[...drivers.keys()].join(", ")}.`,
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
}
