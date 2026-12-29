import type {
  ManagedGatewayPort,
  ManagedGatewayRequest,
} from "@substrate/contracts/agent-tools/gateway";
import type {
  LocalToolProxy,
  LocalToolRequest,
  WorkspaceApiRequest,
  WorkspaceApiResult,
  WorkspaceApiProxy,
} from "@substrate/contracts/agent-tools/mcp";
import type { IpcValue } from "@substrate/contracts/desktop/ipc";
import {
  harnessEventSchema,
  harnessInstallStateSchema,
  harnessSignInStateSchema,
  harnessKinds,
  type HarnessKind,
  isHarnessErrorCode,
  type HarnessCommand,
  type HarnessConfiguration,
  type HarnessEvent,
  type McpCredentialRequest,
  type McpCredentials,
} from "@substrate/contracts/harness-runtime";
import { diagnosticError, diagnosticLog } from "@substrate/harness-runtime/diagnostics";
import { createJobHistory, type JobSnapshot } from "@substrate/harness-runtime/job-history";
import { createOpenSessions } from "@substrate/harness-runtime/open-sessions";

import type { DiagnosticLog } from "../app/diagnostic-log.ts";
import {
  HarnessWorkerError,
  type HarnessWorker,
  type HarnessWorkerCall,
  type HarnessWorkerRequest,
} from "./protocol.ts";
import type { WorkerTransportOptions, WorkerTransport } from "./transport.ts";
import { Cause, Clock, Deferred, Effect, Exit, Fiber, Schema, Scope } from "effect";
import type { EventEmitter } from "node:events";

const requestTimeoutMs = 120_000;
const shutdownTimeoutMs = 2_000;
const proxyErrorMaxCharacters = 500;
const sessionOpenTimeoutMs = 5 * 60_000;
const sessionCommandTimeoutMs = 60_000;
const compactionTimeoutMs = 30 * 60_000;

const commandTimeoutMs: Record<HarnessCommand["type"], number> = {
  open: sessionOpenTimeoutMs,
  turn: sessionCommandTimeoutMs,
  steer: sessionCommandTimeoutMs,
  interrupt: sessionCommandTimeoutMs,
  respond: sessionCommandTimeoutMs,
  compact: compactionTimeoutMs,
  "inspect-session": sessionCommandTimeoutMs,
  "cancel-work": sessionCommandTimeoutMs,
  close: sessionCommandTimeoutMs,
};

interface WorkerRequestFields {
  workerRequestId: number;
  method: HarnessWorkerCall["method"];
  command?: HarnessCommand["type"];
  sessionId?: string;
  scanSource?: "scheduled" | "explicit";
}

class WorkerProxyError extends Schema.TaggedError<
  WorkerProxyError,
  { readonly brand: unique symbol }
>()("WorkerProxyError", {
  cause: Schema.Defect(),
}) {}

export type WorkerRetention = {
  activeRequests: number;
  ownsJob: boolean;
  openSessions: boolean;
  idleTimerArmed: boolean;
  restoredBy?: Exclude<HarnessWorkerCall["method"], "initialize" | "dispose">;
  restoredScanSource?: "scheduled" | "explicit";
  idleDeadlineAt?: number;
};

export const makeHarnessProcess = Effect.fnUntraced(function* (
  processes: {
    fork: (
      entry: string,
      args: string[],
      options: WorkerTransportOptions,
    ) => Pick<WorkerTransport, "postMessage"> &
      Pick<EventEmitter, "on" | "off"> & {
        kill(): void;
      };
  },
  entry: string,
  accountDirectory: string,
  onEvent: (event: HarnessEvent) => void,
  proxy: WorkspaceApiProxy,
  localTools: LocalToolProxy,
  options: {
    commandMs?: number;
    requestMs?: number;
    log?: DiagnosticLog;
    idleMs?: number;
    retention?: Set<() => WorkerRetention>;
    gateway?: ManagedGatewayPort;
  } = {},
  credentials: (request: McpCredentialRequest) => Promise<McpCredentials> = async () => ({
    status: "sign-in-required",
  }),
  onAuthChange?: (harness: HarnessKind) => void,
  onStatusChange?: (harness: HarnessKind) => void,
  lifecycle?: {
    jobs: ReturnType<typeof createJobHistory>;
    resume?: HarnessConfiguration[];
    restoredBy?: WorkerRetention["restoredBy"];
    restoredScanSource?: WorkerRetention["restoredScanSource"];
    configured(configuration: HarnessConfiguration): void;
    park(): void;
  },
): Effect.fn.Return<HarnessWorker> {
  const services = yield* Effect.context();
  const runSync = Effect.runSyncWith(services);
  const runPromise = Effect.runPromiseWith(services);
  const runPromiseExit = Effect.runPromiseExitWith(services);
  const workerId = crypto.randomUUID();
  const log = diagnosticLog(options.log, { workerId });
  const env = Object.fromEntries(
    [
      "PATH",
      "Path",
      "PATHEXT",
      "SHELL",
      // The Codex Windows installer checks OS instead of detecting the platform.
      "OS",
      "SystemRoot",
      "WINDIR",
      "TEMP",
      "TMP",
      "HOME",
      "USER",
      "LOGNAME",
      "USERPROFILE",
      "APPDATA",
      "LOCALAPPDATA",
      // Harness CLIs and their installers reach the network through the user's proxy.
      "HTTP_PROXY",
      "HTTPS_PROXY",
      "NO_PROXY",
      "http_proxy",
      "https_proxy",
      "no_proxy",
    ].flatMap((key) => (process.env[key] ? [[key, process.env[key]!]] : [])),
  );
  const scope = Scope.makeUnsafe("parallel");
  const clock = yield* Clock.Clock;
  let exited = false;
  const child = yield* Effect.acquireRelease(
    Effect.sync(() =>
      processes.fork(entry, [], {
        serviceName: "Substrate Harness",
        env,
        stdio: "ignore",
      }),
    ),
    (child) =>
      Effect.sync(() => {
        try {
          if (!exited) child.kill();
        } finally {
          child.off("exit", onExit);
          child.off("message", onMessage);
        }
      }),
  ).pipe(Scope.provide(scope));
  let nextID = 0;
  let disposed = false;
  const stop = yield* Deferred.make<void>();
  const closed = runPromise(
    Deferred.await(stop).pipe(Effect.ensuring(Scope.close(scope, Exit.void))),
  );
  const open = createOpenSessions();
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let idleDeadlineAt: number | undefined;
  let active = 0;
  const jobs = lifecycle?.jobs ?? createJobHistory();
  const retention = () => {
    const state: WorkerRetention = {
      activeRequests: active,
      ownsJob: jobs.busy(),
      openSessions: !open.empty(),
      idleTimerArmed: idleTimer !== undefined,
    };
    if (lifecycle?.restoredBy) state.restoredBy = lifecycle.restoredBy;
    if (lifecycle?.restoredScanSource) state.restoredScanSource = lifecycle.restoredScanSource;
    if (idleTimer !== undefined) state.idleDeadlineAt = idleDeadlineAt;
    return state;
  };
  options.retention?.add(retention);
  function scheduleIdle() {
    if (!lifecycle || disposed) return;
    if (active || jobs.busy() || !open.empty()) return;
    clearTimeout(idleTimer);
    const idleMs = options.idleMs ?? 5 * 60_000;
    idleDeadlineAt = clock.currentTimeMillisUnsafe() + idleMs;
    idleTimer = setTimeout(() => {
      log("harness.worker.retirement-requested", { level: "info", reason: "idle" });
      lifecycle.park();
    }, idleMs);
    idleTimer.unref();
  }
  const pending = new Map<
    number,
    {
      response: Deferred.Deferred<IpcValue, HarnessWorkerError>;
      started: number;
      fields: WorkerRequestFields;
    }
  >();
  function stopped() {
    if (Deferred.isDoneUnsafe(stop)) return;
    Deferred.doneUnsafe(stop, Effect.void);
    options.retention?.delete(retention);
    clearTimeout(idleTimer);
    disposed = true;
    pending.clear();
    closeOpenSessions();
  }
  function closeOpenSessions() {
    for (const event of open.exited()) {
      try {
        onEvent(event);
      } catch (error) {
        log("harness.worker.event-failed", { level: "error", ...diagnosticError(error) });
      }
    }
  }
  function answer<Request, Result extends WorkspaceApiResult | McpCredentials>(
    id: number,
    request: Request,
    handler: (request: Request) => Promise<Result>,
    key: "apiResponse" | "localResponse" | "credentialResponse" | "gatewayResponse",
  ) {
    if (disposed) return;
    runSync(
      Effect.tryPromise({
        try: () => handler(request),
        catch: (cause) => new WorkerProxyError({ cause }),
      }).pipe(
        Effect.match({
          onSuccess: (result) => ({ [key]: id, result }),
          onFailure: ({ cause }) => {
            log("harness.worker.proxy-failed", {
              level: "error",
              requestId: id,
              channel: key,
              ...diagnosticError(cause),
            });
            // The worker logs the cause; the agent is told only that the operation is unavailable.
            const error = (cause instanceof Error && cause.message) || "Request failed.";
            return { [key]: id, error: error.slice(0, proxyErrorMaxCharacters) };
          },
        }),
        Effect.flatMap((message) =>
          Effect.try({
            try: () => {
              if (!disposed) child.postMessage(message);
            },
            catch: () => new HarnessWorkerError("worker-stopped"),
          }),
        ),
        Effect.catch(() => Effect.sync(stopped)),
        Effect.forkIn(scope, { startImmediately: true }),
      ),
    );
  }
  log("harness.worker.started", {
    level: "info",
    restoredBy: lifecycle?.restoredBy ?? "startup",
    scanSource: lifecycle?.restoredScanSource ?? "none",
  });
  function onExit(code: number) {
    exited = true;
    log("harness.worker.exited", {
      level: disposed ? "info" : "error",
      exitCode: code,
      expected: disposed,
    });
    stopped();
  }
  function onMessage(message: {
    id: number;
    result?: IpcValue;
    error?: string;
    code?: string;
    event?: HarnessEvent;
    api?: WorkspaceApiRequest;
    local?: LocalToolRequest;
    credential?: McpCredentialRequest;
    gateway?: ManagedGatewayRequest;
    authChanged?: HarnessKind;
    statusChanged?: HarnessKind;
    job?: JobSnapshot;
  }) {
    if (message.job) {
      if (disposed) return;
      const job =
        "jobId" in message.job
          ? harnessInstallStateSchema.safeParse(message.job)
          : harnessSignInStateSchema.safeParse(message.job);
      if (!job.success || job.data.cursor < job.data.output.length) {
        log("harness.worker.invalid-event", { level: "error" });
        stopped();
        return;
      }
      clearTimeout(idleTimer);
      idleTimer = undefined;
      jobs.change(job.data);
      scheduleIdle();
      return;
    }
    if (message.gateway) {
      answer(
        message.id,
        message.gateway,
        options.gateway ??
          (async () => {
            throw new Error("Managed gateway unavailable.");
          }),
        "gatewayResponse",
      );
      return;
    }
    if (message.statusChanged) {
      if (!disposed && harnessKinds.includes(message.statusChanged))
        onStatusChange?.(message.statusChanged);
      return;
    }
    if (message.authChanged) {
      if (!disposed && harnessKinds.includes(message.authChanged))
        onAuthChange?.(message.authChanged);
      return;
    }
    if (message.api) {
      answer(message.id, message.api, proxy, "apiResponse");
      return;
    }
    if (message.local) {
      answer(message.id, message.local, localTools, "localResponse");
      return;
    }
    if (message.credential) {
      answer(message.id, message.credential, credentials, "credentialResponse");
      return;
    }
    if (message.event) {
      if (disposed) return;
      const event = harnessEventSchema.safeParse(message.event);
      if (!event.success) {
        log("harness.worker.invalid-event", { level: "error" });
        stopped();
        return;
      }
      open.observe(event.data);
      if (event.data.type === "session.closed") scheduleIdle();
      onEvent(event.data);
      return;
    }
    const request = pending.get(message.id);
    if (!request) {
      log("harness.worker.unmatched-response", { level: "warn", requestId: message.id });
      return;
    }
    pending.delete(message.id);
    const fields = {
      ...request.fields,
      ms: clock.currentTimeMillisUnsafe() - request.started,
    };
    if (message.error) {
      const code = isHarnessErrorCode(message.code) ? message.code : "harness-error";
      log("harness.worker.request-failed", { ...fields, level: "error", code });
      Deferred.doneUnsafe(request.response, Effect.fail(new HarnessWorkerError(code)));
    } else {
      log("harness.worker.request-completed", { ...fields, level: "info" });
      Deferred.doneUnsafe(request.response, Effect.succeed(message.result));
    }
  }
  child.on("exit", onExit);
  child.on("message", onMessage);

  async function runRequest(fiber: Fiber.Fiber<IpcValue, HarnessWorkerError>): Promise<IpcValue> {
    const exit = await runPromiseExit(Fiber.join(fiber));
    if (Exit.isSuccess(exit)) return exit.value;
    if (Cause.hasInterruptsOnly(exit.cause)) throw new HarnessWorkerError("worker-stopped");
    throw Cause.squash(exit.cause);
  }

  function send(call: HarnessWorkerCall): Promise<IpcValue> {
    if (disposed) return Promise.reject(new HarnessWorkerError("worker-stopped"));
    const command = call.method === "execute" ? call.value : undefined;
    const fiber = runSync(
      Effect.gen(function* () {
        const id = ++nextID;
        const fields: WorkerRequestFields = {
          workerRequestId: id,
          method: call.method,
        };
        if (call.method === "scanSkillPackages")
          fields.scanSource = call.value.scheduled ? "scheduled" : "explicit";
        if (command) {
          fields.command = command.type;
          fields.sessionId = command.sessionId;
        }
        log("harness.worker.request-started", { ...fields, level: "info" });
        const response = Deferred.makeUnsafe<IpcValue, HarnessWorkerError>();
        const deadlineMs = command
          ? (options.commandMs ?? commandTimeoutMs[command.type])
          : (options.requestMs ?? requestTimeoutMs);
        pending.set(id, { response, started: clock.currentTimeMillisUnsafe(), fields });
        yield* Effect.try({
          try: () => child.postMessage({ id, workerId, ...call } satisfies HarnessWorkerRequest),
          catch: () => new HarnessWorkerError("worker-stopped"),
        }).pipe(Effect.tapError(() => Effect.sync(stopped)));
        return yield* Deferred.await(response).pipe(
          Effect.timeoutOrElse({
            duration: deadlineMs,
            orElse: () =>
              Effect.gen(function* () {
                log("harness.worker.request-timeout", {
                  ...fields,
                  level: command ? "warn" : "error",
                  deadlineMs,
                  workMayContinue: !!command,
                });
                if (!command) stopped();
                return yield* Effect.fail(
                  new HarnessWorkerError(command ? "timeout" : "worker-stopped"),
                );
              }),
          }),
          Effect.ensuring(Effect.sync(() => pending.delete(id))),
        );
      }).pipe(Effect.forkIn(scope, { startImmediately: true })),
    );
    return runRequest(fiber);
  }
  async function request(call: HarnessWorkerCall): Promise<IpcValue> {
    if (call.method !== "execute" || call.value.type !== "open") return send(call);
    const command = call.value;
    open.opening(command);
    try {
      const ref = await send(call);
      open.opened(command.sessionId);
      return ref;
    } catch (error) {
      if (error instanceof HarnessWorkerError)
        open.openFailed(command.sessionId, error.code === "timeout");
      throw error;
    }
  }
  const ready = send({ method: "initialize", value: accountDirectory, resume: lifecycle?.resume });
  void ready.then(scheduleIdle, () => {});
  return {
    request: async (method, ...[value]) => {
      clearTimeout(idleTimer);
      idleTimer = undefined;
      active++;
      try {
        await ready;
        // SAFETY: HarnessWorker types value by method; TypeScript cannot correlate the two here.
        const call = { method, value } as HarnessWorkerCall;
        const result = await request(call);
        if (call.method === "configure") lifecycle?.configured(call.value);
        return result;
      } finally {
        active--;
        scheduleIdle();
      }
    },
    dispose() {
      if (disposed) return closed;
      options.retention?.delete(retention);
      clearTimeout(idleTimer);
      // A failed send can close the scope before the shutdown fiber starts.
      const shutdown = send({ method: "dispose" }).catch(() => {});
      disposed = true;
      closeOpenSessions();
      runSync(
        Effect.promise(() => shutdown).pipe(
          Effect.timeoutOrElse({ duration: shutdownTimeoutMs, orElse: () => Effect.void }),
          Effect.andThen(Effect.sync(stopped)),
          Effect.forkIn(scope, { startImmediately: true }),
        ),
      );
      return closed;
    },
  };
});

export function createHarnessProcess(
  ...args: Parameters<typeof makeHarnessProcess>
): HarnessWorker {
  const configurations = new Map<string, HarnessConfiguration>();
  const jobs = createJobHistory();
  const retirements = Scope.makeUnsafe("parallel");
  let disposed = false;
  let closing: Promise<void> | undefined;
  function park() {
    const current = worker;
    worker = undefined;
    if (!current) return;
    Effect.runSync(
      Effect.promise(async () => current.dispose()).pipe(
        Effect.forkIn(retirements, { startImmediately: true, uninterruptible: true }),
      ),
    );
  }

  function start(
    resume?: HarnessConfiguration[],
    restoredBy?: WorkerRetention["restoredBy"],
    restoredScanSource?: WorkerRetention["restoredScanSource"],
  ) {
    const [processes, entry, directory, event, proxy, tools, options, credentials, auth, status] =
      args;
    return Effect.runSync(
      makeHarnessProcess(
        processes,
        entry,
        directory,
        event,
        proxy,
        tools,
        options,
        credentials,
        auth,
        status,
        {
          jobs,
          resume,
          restoredBy,
          restoredScanSource,
          configured(configuration) {
            if (disposed) return;
            if (configuration.agents.length)
              configurations.set(configuration.organizationId, configuration);
            else configurations.delete(configuration.organizationId);
          },
          park,
        },
      ),
    );
  }
  let worker: HarnessWorker | undefined = start();
  return {
    async request(method, ...args) {
      if (disposed) throw new HarnessWorkerError("worker-stopped");
      if (method === "readSignIn" || method === "readInstall") {
        // SAFETY: request arguments are keyed by method in HarnessWorker.
        const result = jobs.read(args[0] as Parameters<typeof jobs.read>[0]);
        if (result) return result;
      }
      if (!worker && method === "closeOrganization") return;
      if (!worker) {
        let source: WorkerRetention["restoredScanSource"];
        if (method === "scanSkillPackages") {
          // SAFETY: HarnessWorker correlates scanSkillPackages with this scope argument.
          const scope = args[0] as Extract<
            HarnessWorkerCall,
            { method: "scanSkillPackages" }
          >["value"];
          source = scope.scheduled ? "scheduled" : "explicit";
        }
        worker = start([...configurations.values()], method, source);
      }
      return worker.request(method, ...args);
    },
    dispose() {
      if (closing) return closing;
      disposed = true;
      configurations.clear();
      jobs.clear();
      park();
      closing = Effect.runPromise(Scope.close(retirements, Exit.void));
      return closing;
    },
  };
}
