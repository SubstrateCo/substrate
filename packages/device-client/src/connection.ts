import type {
  DeviceConnectGrantOutput,
  DeviceDescriptor,
  DeviceEvent,
} from "@substrate/contracts/device-api";

import { DeviceClient, type DeviceSession } from "./client";
import { deviceError, DeviceClientError } from "./errors";
import { generateClientIdentity, type DeviceClientIdentity } from "./identity";
import { createDeviceTransport, type DeviceTransport } from "./transport";
import { DateTime, Effect, Schedule, Stream } from "effect";

export interface DeviceConnectionScope {
  platformOrigin: string;
  userId: string;
  deviceId: string;
}
export interface DeviceConnectionTarget extends DeviceConnectionScope {
  endpoint: string;
  organizationIds: readonly string[];
  bootstrapToken?: string;
  routes?: readonly DeviceConnectionRoute[];
}
export interface DeviceConnectionRoute {
  endpoint: string;
  kind: "local" | "direct" | "relay";
  bootstrapToken?: string;
}
export type DeviceConnectionStatus =
  | "disconnected"
  | "connecting"
  | "connected"
  | "offline"
  | "revoked"
  | "unauthorized";
export interface DeviceConnectionSnapshot {
  readonly status: DeviceConnectionStatus;
  readonly descriptor?: DeviceDescriptor;
  readonly error?: DeviceClientError;
}
export interface DeviceConnectionManagerOptions {
  connectGrant(
    input: DeviceConnectionScope & { clientPublicKeyThumbprint: string; organizationIds: string[] },
    signal: AbortSignal,
  ): Promise<DeviceConnectGrantOutput>;
  transport?: (target: DeviceConnectionTarget) => DeviceTransport;
  reconnectSchedule?: Schedule.Schedule<unknown, DeviceClientError>;
  now?: () => number;
}
export const deviceConnectionKey = (scope: DeviceConnectionScope) =>
  JSON.stringify([new URL(scope.platformOrigin).origin, scope.userId, scope.deviceId]);

function errorStatus(error: DeviceClientError): DeviceConnectionStatus {
  if (error.code === "revoked") return "revoked";
  if (error.code === "unauthorized" || error.code === "forbidden") return "unauthorized";
  return "offline";
}

/** A connection owns all requests and streams for exactly one account and device. */
export class DeviceConnection {
  private snapshot: DeviceConnectionSnapshot = { status: "disconnected" };
  private session: DeviceSession | undefined;
  private identity: DeviceClientIdentity | undefined;
  private pending: Promise<void> | undefined;
  private readonly abort = new AbortController();
  private watching = false;
  private readonly listeners = new Set<() => void>();
  private readonly eventListeners = new Set<(event: DeviceEvent) => void>();
  readonly client: DeviceClient;
  private selected: DeviceTransport | undefined;

  constructor(
    readonly target: DeviceConnectionTarget,
    private readonly options: DeviceConnectionManagerOptions,
  ) {
    const owned: DeviceTransport = {
      origin: target.endpoint,
      request: (path, init = {}) =>
        (this.selected ?? this.routeTransport(this.routes()[0]!)).request(path, {
          ...init,
          signal: init.signal
            ? AbortSignal.any([init.signal, this.abort.signal])
            : this.abort.signal,
        }),
    };
    this.client = new DeviceClient(
      owned,
      () => this.session,
      (signal) => this.ensure(signal),
      (signal) => {
        this.session = undefined;
        return this.ensure(signal);
      },
    );
  }

  getSnapshot = () => this.snapshot;
  private routes(): readonly DeviceConnectionRoute[] {
    return (
      this.target.routes ?? [
        {
          endpoint: this.target.endpoint,
          kind: this.target.bootstrapToken ? "local" : "direct",
          bootstrapToken: this.target.bootstrapToken,
        },
      ]
    );
  }
  private routeTransport(route: DeviceConnectionRoute) {
    if (
      route.kind === "relay" &&
      new URL(route.endpoint).origin !== new URL(this.target.platformOrigin).origin
    )
      throw new DeviceClientError({ code: "protocol", message: "Relay platform mismatch." });
    return (
      this.options.transport?.({
        ...this.target,
        endpoint: route.endpoint,
        bootstrapToken: route.bootstrapToken,
      }) ?? createDeviceTransport({ origin: route.endpoint, relay: route.kind === "relay" })
    );
  }
  get activeSession() {
    return this.session;
  }
  get isClosed() {
    return this.abort.signal.aborted;
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  subscribeEvents = (listener: (event: DeviceEvent) => void) => {
    this.eventListeners.add(listener);
    return () => {
      this.eventListeners.delete(listener);
    };
  };

  private update(snapshot: DeviceConnectionSnapshot) {
    this.snapshot = snapshot;
    for (const listener of this.listeners) listener();
  }

  ensure(signal?: AbortSignal): Effect.Effect<void, DeviceClientError> {
    return Effect.callback<void, DeviceClientError>((resume, interrupted) => {
      if (this.abort.signal.aborted)
        return resume(
          new DeviceClientError({
            code: this.snapshot.status === "revoked" ? "revoked" : "cancelled",
            message: "This device connection has closed.",
          }),
        );
      const onAbort = () =>
        resume(new DeviceClientError({ code: "cancelled", message: "Device request cancelled." }));
      if (signal?.aborted) return onAbort();
      const now = this.options.now?.() ?? DateTime.toEpochMillis(Effect.runSync(DateTime.now));
      if (this.session && Date.parse(this.session.expiresAt) > now + 5_000)
        return resume(Effect.void);
      const waiting = signal ? AbortSignal.any([signal, this.abort.signal]) : this.abort.signal;
      waiting.addEventListener("abort", onAbort, { once: true, signal: interrupted });
      this.pending ??= this.open().finally(() => {
        this.pending = undefined;
      });
      const finish = (result: Effect.Effect<void, DeviceClientError>) => {
        waiting.removeEventListener("abort", onAbort);
        if (!waiting.aborted && !interrupted.aborted) resume(result);
      };
      void this.pending.then(
        () => finish(Effect.void),
        (cause) => finish(deviceError(cause)),
      );
    });
  }

  private async open() {
    this.update({ ...this.snapshot, status: "connecting", error: undefined });
    try {
      this.identity ??= await Effect.runPromise(generateClientIdentity());
      this.abort.signal.throwIfAborted();
      let lastError: DeviceClientError | undefined;
      for (const route of this.routes()) {
        const handshake = AbortSignal.any([this.abort.signal, AbortSignal.timeout(5_000)]);
        this.selected = this.routeTransport(route);
        try {
          const descriptor = await this.client.descriptor(handshake);
          if (descriptor.deviceId !== this.target.deviceId || descriptor.protocolVersion !== 1)
            throw new DeviceClientError({
              code: "protocol",
              message: "The endpoint belongs to a different device or protocol version.",
            });
          if (!descriptor.ready)
            throw new DeviceClientError({
              code: "offline",
              message: "This device is still starting. It will reconnect when ready.",
            });
          const clientPublicKeyThumbprint = this.identity.clientPublicKeyThumbprint;
          const redemption =
            route.kind === "local" && route.bootstrapToken
              ? {
                  kind: "local-bootstrap" as const,
                  token: route.bootstrapToken,
                  clientPublicKeyThumbprint,
                }
              : {
                  kind: "connect-grant" as const,
                  ...(await this.options.connectGrant(
                    {
                      platformOrigin: this.target.platformOrigin,
                      userId: this.target.userId,
                      deviceId: this.target.deviceId,
                      organizationIds: [...this.target.organizationIds],
                      clientPublicKeyThumbprint,
                    },
                    handshake,
                  )),
                  clientPublicKeyThumbprint,
                };
          // Only the redemption fields are sent: grant expiry is platform metadata.
          const session = await this.client
            .redeem(
              redemption.kind === "connect-grant"
                ? { kind: redemption.kind, grant: redemption.grant, clientPublicKeyThumbprint }
                : redemption,
              handshake,
            )
            .catch((cause: unknown) => {
              // A new platform grant can race the daemon observing its new runtime epoch.
              const denied = cause instanceof DeviceClientError && cause.code === "unauthorized";
              if (redemption.kind === "connect-grant" && denied)
                throw new DeviceClientError({
                  code: "offline",
                  message: "This device is renewing its connection. It will reconnect shortly.",
                });
              throw cause;
            });
          handshake.throwIfAborted();
          const now = this.options.now?.() ?? DateTime.toEpochMillis(Effect.runSync(DateTime.now));
          if (Date.parse(session.expiresAt) <= now + 5_000)
            throw new DeviceClientError({
              code: "unauthorized",
              message: "The device issued an expired session. Check its clock.",
            });
          this.session = session;
          this.update({ status: "connected", descriptor });
          return;
        } catch (cause) {
          this.session = undefined;
          lastError = deviceError(cause);
          if (lastError.code !== "offline" || this.abort.signal.aborted) throw lastError;
        }
      }
      throw (
        lastError ??
        new DeviceClientError({ code: "offline", message: "No device routes are available." })
      );
    } catch (cause) {
      this.session = undefined;
      const error = deviceError(cause);
      if (!this.abort.signal.aborted)
        this.update({ ...this.snapshot, status: errorStatus(error), error });
      throw error;
    }
  }

  /** One Effect retry schedule owns reconnection; stopping interrupts both backoff and SSE. */
  start() {
    if (this.watching || this.abort.signal.aborted) return;
    this.watching = true;
    const watch = Effect.gen({ self: this }, function* () {
      let resynced = false;
      const resync = () => {
        if (resynced || !this.session || this.abort.signal.aborted) return;
        resynced = true;
        for (const organizationId of this.target.organizationIds)
          this.publish({ version: 1, id: "reconnected", type: "resync", organizationId });
      };
      const events = this.client.events(this.abort.signal, resync);
      yield* Stream.runForEach(events, (event) => Effect.sync(() => this.publish(event))).pipe(
        Effect.tapError((error) => (error.code === "offline" ? Effect.sync(resync) : Effect.void)),
      );
      this.session = undefined;
      return yield* new DeviceClientError({
        code: "offline",
        message: "The device disconnected. Reconnecting…",
      });
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          if (this.abort.signal.aborted) return;
          this.session = undefined;
          this.update({ ...this.snapshot, status: errorStatus(error), error });
        }),
      ),
      Effect.retry(
        (
          this.options.reconnectSchedule ??
          Schedule.min([Schedule.exponential("500 millis"), Schedule.spaced("30 seconds")])
        ).pipe(
          Schedule.while(({ input }) => input.code === "offline" && !this.abort.signal.aborted),
        ),
      ),
    );
    void Effect.runPromise(watch, { signal: this.abort.signal })
      .catch(() => {})
      .finally(() => {
        this.watching = false;
      });
  }

  private publish(event: DeviceEvent) {
    if (this.abort.signal.aborted || !this.target.organizationIds.includes(event.organizationId))
      return;
    for (const listener of this.eventListeners) listener(event);
  }

  close(status: "disconnected" | "revoked" | "unauthorized" = "disconnected") {
    this.abort.abort();
    this.session = undefined;
    this.identity = undefined;
    this.update({ status });
    this.eventListeners.clear();
  }
}

function sameGrants(current: readonly string[], next: readonly string[]) {
  return (
    current.length === next.length &&
    current.every((id) => next.includes(id)) &&
    next.every((id) => current.includes(id))
  );
}

function sameRoutes(current: DeviceConnectionTarget, next: DeviceConnectionTarget) {
  if (current.endpoint !== next.endpoint || current.bootstrapToken !== next.bootstrapToken)
    return false;
  const a = current.routes;
  const b = next.routes;
  if (!a || !b) return a === b;
  return (
    a.length === b.length &&
    a.every((route, index) => {
      const other = b[index]!;
      return (
        route.kind === other.kind &&
        route.endpoint === other.endpoint &&
        route.bootstrapToken === other.bootstrapToken
      );
    })
  );
}

export class DeviceConnectionManager {
  private readonly connections = new Map<string, DeviceConnection>();
  private principal: string | undefined;
  constructor(private readonly options: DeviceConnectionManagerOptions) {}

  setIdentity(platformOrigin: string, userId: string) {
    const principal = JSON.stringify([new URL(platformOrigin).origin, userId]);
    if (principal !== this.principal) this.disconnectAll();
    this.principal = principal;
  }

  reconcile(target: DeviceConnectionScope | DeviceConnectionTarget): DeviceConnection | undefined {
    const connection = this.get(target);
    if (!connection || connection.getSnapshot().status === "revoked") return connection;
    if (connection.isClosed) return undefined;
    const current = connection.target;
    if (
      "endpoint" in target &&
      sameRoutes(current, target) &&
      sameGrants(current.organizationIds, target.organizationIds)
    )
      return connection;
    connection.close();
    return undefined;
  }

  connection(target: DeviceConnectionTarget): DeviceConnection {
    this.setIdentity(target.platformOrigin, target.userId);
    const existing = this.reconcile(target);
    if (existing) return existing;
    const connection = new DeviceConnection(target, this.options);
    this.connections.set(deviceConnectionKey(target), connection);
    return connection;
  }

  get(scope: DeviceConnectionScope) {
    return this.connections.get(deviceConnectionKey(scope));
  }
  revoke(scope: DeviceConnectionScope) {
    this.get(scope)?.close("revoked");
  }
  disconnectAll() {
    for (const connection of this.connections.values()) connection.close();
    this.connections.clear();
    this.principal = undefined;
  }
}
