import type {
  LocalToolProxy,
  LocalToolRequest,
  WorkspaceApiRequest,
  WorkspaceApiProxy,
} from "@substrate/contracts/agent-tools/mcp";
import type { IpcValue } from "@substrate/contracts/desktop/ipc";
import {
  harnessEventSchema,
  harnessKinds,
  type HarnessKind,
  isHarnessErrorCode,
  type HarnessCommand,
  type HarnessEvent,
  type McpCredentialRequest,
  type McpCredentials,
} from "@substrate/contracts/harness-runtime";
import { diagnosticError, diagnosticLog } from "@substrate/harness-runtime";

import type { DiagnosticLog } from "../../app/diagnostic-log.ts";
import { createOpenSessions } from "./open-sessions.ts";
import {
  HarnessWorkerError,
  type HarnessWorker,
  type HarnessWorkerCall,
  type HarnessWorkerRequest,
} from "./protocol.ts";
import type { ForkOptions, UtilityProcess } from "electron";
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
  close: sessionCommandTimeoutMs,
};

interface WorkerRequestFields {
  workerRequestId: number;
  method: HarnessWorkerCall["method"];
  command?: HarnessCommand["type"];
  sessionId?: string;
}

export function createHarnessProcess(
  processes: {
    fork: (
      entry: string,
      args: string[],
      options: ForkOptions,
    ) => Pick<UtilityProcess, "postMessage"> &
      Pick<EventEmitter, "on"> & {
        kill(): void;
      };
  },
  entry: string,
  accountDirectory: string,
  onEvent: (event: HarnessEvent) => void,
  proxy: WorkspaceApiProxy,
  localTools: LocalToolProxy,
  options: { commandMs?: number; requestMs?: number; log?: DiagnosticLog } = {},
  credentials: (request: McpCredentialRequest) => Promise<McpCredentials> = async () => ({
    status: "sign-in-required",
  }),
  onAuthChange?: (harness: HarnessKind) => void,
  onStatusChange?: (harness: HarnessKind) => void,
): HarnessWorker {
  const workerId = crypto.randomUUID();
  const log = diagnosticLog(options.log, { workerId });
  const env = Object.fromEntries(
    [
      "PATH",
      "Path",
      "PATHEXT",
      "SHELL",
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
  const child = processes.fork(entry, [], {
    serviceName: "Substrate Harness",
    env,
    stdio: "ignore",
  });
  let nextID = 0;
  let disposed = false;
  let stoppedOnce = false;
  const open = createOpenSessions();
  const pending = new Map<
    number,
    {
      resolve: (value: IpcValue) => void;
      reject: (reason: Error) => void;
      timer: ReturnType<typeof setTimeout>;
      started: number;
      fields: WorkerRequestFields;
    }
  >();
  function stopped() {
    if (stoppedOnce) return;
    stoppedOnce = true;
    disposed = true;
    for (const request of pending.values()) {
      clearTimeout(request.timer);
      request.reject(new HarnessWorkerError("worker-stopped"));
    }
    pending.clear();
    closeOpenSessions();
  }
  function closeOpenSessions() {
    for (const event of open.exited()) {
      try {
        onEvent(event);
      } catch {}
    }
  }
  function answer<Request, Result>(
    id: number,
    request: Request,
    handler: (request: Request) => Promise<Result>,
    key: "apiResponse" | "localResponse" | "credentialResponse",
  ) {
    if (disposed) return;
    void handler(request).then(
      (result) => {
        if (!disposed) child.postMessage({ [key]: id, result });
      },
      (cause: unknown) => {
        log("harness.worker.proxy-failed", {
          level: "error",
          requestId: id,
          channel: key,
          ...diagnosticError(cause),
        });
        // The worker logs the cause; the agent is told only that the operation is unavailable.
        const error = (cause instanceof Error && cause.message) || "Request failed.";
        if (!disposed)
          child.postMessage({ [key]: id, error: error.slice(0, proxyErrorMaxCharacters) });
      },
    );
  }
  log("harness.worker.started", { level: "info" });
  child.on("exit", (code: number) => {
    log("harness.worker.exited", {
      level: disposed ? "info" : "error",
      exitCode: code,
      expected: disposed,
    });
    stopped();
  });
  child.on(
    "message",
    (message: {
      id: number;
      result?: IpcValue;
      error?: string;
      code?: string;
      event?: HarnessEvent;
      api?: WorkspaceApiRequest;
      local?: LocalToolRequest;
      credential?: McpCredentialRequest;
      authChanged?: HarnessKind;
      statusChanged?: HarnessKind;
    }) => {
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
          child.kill();
          stopped();
          return;
        }
        open.observe(event.data);
        onEvent(event.data);
        return;
      }
      const request = pending.get(message.id);
      if (!request) {
        log("harness.worker.unmatched-response", { level: "warn", requestId: message.id });
        return;
      }
      pending.delete(message.id);
      clearTimeout(request.timer);
      const fields = {
        ...request.fields,
        ms: Date.now() - request.started,
      };
      if (message.error)
        log("harness.worker.request-failed", {
          ...fields,
          level: "error",
          code: isHarnessErrorCode(message.code) ? message.code : "harness-error",
        });
      else log("harness.worker.request-completed", { ...fields, level: "info" });
      if (message.error)
        request.reject(
          new HarnessWorkerError(isHarnessErrorCode(message.code) ? message.code : "harness-error"),
        );
      else request.resolve(message.result);
    },
  );
  function send(call: HarnessWorkerCall): Promise<IpcValue> {
    if (disposed) return Promise.reject(new HarnessWorkerError("worker-stopped"));
    const command = call.method === "execute" ? call.value : undefined;
    return new Promise((resolve, reject) => {
      const id = ++nextID;
      const fields: WorkerRequestFields = {
        workerRequestId: id,
        method: call.method,
      };
      if (command) {
        fields.command = command.type;
        fields.sessionId = command.sessionId;
      }
      log("harness.worker.request-started", { ...fields, level: "info" });
      const timer = command
        ? setTimeout(() => {
            log("harness.worker.request-timeout", {
              ...fields,
              level: "warn",
              deadlineMs: options.commandMs ?? commandTimeoutMs[command.type],
              workMayContinue: true,
            });
            pending.delete(id);
            reject(new HarnessWorkerError("timeout"));
          }, options.commandMs ?? commandTimeoutMs[command.type])
        : setTimeout(() => {
            log("harness.worker.request-timeout", {
              ...fields,
              level: "error",
              deadlineMs: options.requestMs ?? requestTimeoutMs,
              workMayContinue: false,
            });
            child.kill();
            stopped();
          }, options.requestMs ?? requestTimeoutMs);
      pending.set(id, { resolve, reject, timer, started: Date.now(), fields });
      child.postMessage({ id, workerId, ...call } satisfies HarnessWorkerRequest);
    });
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
      if (error instanceof HarnessWorkerError && error.code !== "timeout")
        open.openFailed(command.sessionId);
      throw error;
    }
  }
  const ready = send({ method: "initialize", value: accountDirectory });
  void ready.catch(() => {});
  return {
    request: async (method, ...[value]) => {
      await ready;
      // SAFETY: HarnessWorker types value by method; TypeScript cannot correlate the two here.
      return request({ method, value } as HarnessWorkerCall);
    },
    dispose() {
      if (disposed) return;
      const shutdown = send({ method: "dispose" });
      disposed = true;
      closeOpenSessions();
      const deadline = setTimeout(stop, shutdownTimeoutMs);
      function stop() {
        clearTimeout(deadline);
        child.kill();
        stopped();
      }
      void shutdown.then(stop, stop);
    },
  };
}
