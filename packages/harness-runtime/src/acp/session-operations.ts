import type { HarnessCancellationTarget } from "@substrate/contracts/harness-runtime";

import { HarnessError } from "../errors.ts";
import { NativeLifecycleError } from "../native.ts";
import type { AcpConfigOption } from "./api.ts";
import { authSnapshot } from "./auth/auth.ts";
import type { SessionCancellation } from "./cancellation.ts";
import { bounded } from "./driver-sessions.ts";
import type { AcpDriverConnection, AcpDriverHandlers, DriverCall } from "./driver.ts";
import { quotaSnapshot } from "./quota.ts";
import { requestError } from "./requests/request-errors.ts";
import { Effect } from "effect";

interface SessionAgent<ConfigOption> {
  request(
    method: "session/close" | "session/delete" | "session/set_title",
    params: { sessionId: string; title?: string },
    options: ReturnType<typeof bounded>,
  ): Promise<object>;
  request(
    method: "session/options",
    params: { cwd: string },
    options: ReturnType<typeof bounded>,
  ): Promise<{ configOptions?: ConfigOption[] | null }>;
  request(
    method: "auth/status",
    params: Record<string, never>,
    options: ReturnType<typeof bounded>,
  ): Promise<{ state: string; accounts?: readonly unknown[] | null }>;
  request(
    method: "quota/status",
    params: Record<string, never>,
    options: ReturnType<typeof bounded>,
  ): Promise<object>;
  notify(method: "session/cancel", params: { sessionId: string }): Promise<void>;
}

interface SessionConnection {
  readonly closed: Promise<void>;
  close(error?: Error): void;
}

interface SessionManager {
  readonly cancellation: SessionCancellation;
  drop(sessionId: string, error: Error): void;
  failAll(error: Error): void;
}

interface TurnCancellation {
  beginCancel(): void;
  cancel(): void;
}

export function mapPromptError<A>(
  effect: Effect.Effect<A, HarnessError>,
  signal: AbortSignal,
): DriverCall<A> {
  return effect.pipe(
    Effect.mapError(
      (error) => new NativeLifecycleError({ cause: requestError(error, undefined, signal) }),
    ),
  );
}

export function registerCommonNotifications<
  App extends {
    onNotification(
      method: "quota/status_update",
      handler: (event: { params: Parameters<typeof quotaSnapshot>[0] }) => void,
    ): App;
    onNotification(
      method: "auth/status_update",
      handler: (event: { params: Parameters<typeof authSnapshot>[0] }) => void,
    ): App;
    onNotification(
      method: "elicitation/complete",
      handler: (event: { params: { elicitationId: string } }) => void,
    ): App;
  },
>(app: App, handlers: AcpDriverHandlers, quotaSupported: () => boolean): App {
  return app
    .onNotification("quota/status_update", ({ params }) => {
      if (quotaSupported()) handlers.quotaStatus?.(quotaSnapshot(params));
    })
    .onNotification("auth/status_update", ({ params }) =>
      handlers.authStatus?.(authSnapshot(params)),
    )
    .onNotification("elicitation/complete", ({ params }) =>
      handlers.urlComplete?.(params.elicitationId),
    );
}

export function sessionOperations<ConfigOption>(
  connection: SessionConnection,
  agent: SessionAgent<ConfigOption>,
  sessions: SessionManager,
  call: <T>(run: () => Promise<T>) => DriverCall<T>,
  mapConfigOptions: (options: ConfigOption[] | null | undefined) => AcpConfigOption[],
  turnsOf: (sessionId: string) => TurnCancellation,
  cancelTarget: (target: HarnessCancellationTarget, signal: AbortSignal) => Promise<void>,
): Pick<
  AcpDriverConnection,
  | "closed"
  | "close"
  | "closeSession"
  | "deleteSession"
  | "setSessionTitle"
  | "sessionOptions"
  | "authStatus"
  | "quotaStatus"
  | "cancel"
  | "cancellable"
  | "cancelWork"
> {
  void connection.closed.then(() =>
    sessions.failAll(new HarnessError("disconnected", "The ACP connection closed.")),
  );
  return {
    closed: connection.closed,
    close: (error) => connection.close(error),
    closeSession: (sessionId, signal) =>
      call(async () => {
        sessions.drop(sessionId, new HarnessError("disconnected", "The ACP session closed."));
        await agent.request("session/close", { sessionId }, bounded(signal));
      }),
    deleteSession: (sessionId, signal) =>
      call(async () => {
        sessions.drop(sessionId, new HarnessError("disconnected", "The ACP session was deleted."));
        await agent.request("session/delete", { sessionId }, bounded(signal));
      }),
    setSessionTitle: (sessionId, title, signal) =>
      call(async () => {
        await agent.request("session/set_title", { sessionId, title }, bounded(signal));
      }),
    sessionOptions: (cwd, signal) =>
      call(async () => {
        const options = await agent.request("session/options", { cwd }, bounded(signal));
        return mapConfigOptions(options.configOptions);
      }),
    authStatus: (signal) =>
      call(async () => authSnapshot(await agent.request("auth/status", {}, bounded(signal)))),
    quotaStatus: (signal) =>
      call(async () => quotaSnapshot(await agent.request("quota/status", {}, bounded(signal)))),
    cancel: (sessionId) =>
      call(async () => {
        const turns = turnsOf(sessionId);
        turns.beginCancel();
        const delegated = sessions.cancellation.interrupt(sessionId, cancelTarget);
        try {
          await Promise.all([agent.notify("session/cancel", { sessionId }), delegated]);
        } finally {
          turns.cancel();
        }
      }),
    cancellable: (sessionId) => sessions.cancellation.cancellable(sessionId),
    cancelWork: (sessionId, target) =>
      call(() => sessions.cancellation.cancel(sessionId, target, cancelTarget)),
  };
}
