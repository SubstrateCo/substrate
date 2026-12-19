import {
  apiProtocol,
  supportsApiProtocol,
  type CompatibilityPolicy,
} from "@substrate/contracts/compatibility";
import {
  presenceActivityInput,
  presenceWatchInput,
  realtimeConnectInput,
  viewingInput,
  realtimeMessage,
  realtimeSilenceMs,
  type RealtimeClientMessage,
  type RealtimeUpdate,
  type RealtimeView,
} from "@substrate/contracts/realtime";

import {
  realtimeConnectionMachine,
  type RealtimeConnectionEvent,
  type RealtimeConnectionState,
} from "./connection-machine.ts";
import { Clock, Duration, Effect, Exit, Fiber, Schedule, Scope } from "effect";
import { z } from "zod";

const compatibilityFrame = z.object({ type: z.enum(["ready", "heartbeat"]) });
const reconnectBackoff = Schedule.exponential(500).pipe(
  Schedule.modifyDelay(({ duration }) =>
    Effect.succeed(Math.min(30_000, Duration.toMillis(duration))),
  ),
);

/** Callbacks a transport reports through. Calls from a replaced or ended socket are ignored. */
export interface RealtimeTransportHandlers {
  /** Fence transport-specific asynchronous work to this socket attempt. */
  isCurrent: () => boolean;
  /** Report one decoded text frame. */
  message: (text: string) => void;
  /** Report that the socket ended. Forbidden endings do not retry. */
  end: (forbidden?: boolean) => void;
}

interface RealtimeTransport {
  close(): void;
  send?(text: string): void;
}

/**
 * Owns the realtime connection lifecycle independent of the socket implementation:
 * state transitions, scoped socket attempts, stale-socket fencing, bounded retry with jitter,
 * event validation, and ending a connected socket that stays silent for `realtimeSilenceMs`.
 */
export const makeRealtimeConnection = Effect.fnUntraced(function* ({
  origin,
  emit,
  open: openTransport,
  handshakeTimeout,
  presence = false,
  onIncompatible,
  onCompatibilityUnknown,
  random = Math.random,
  schedule,
}: {
  origin: string;
  emit: (event: RealtimeUpdate) => void;
  /** Create the socket and attach handlers. Throwing counts as a lost connection. */
  open: (url: URL, handlers: RealtimeTransportHandlers) => RealtimeTransport;
  /** End and close a socket that has not become ready within this many milliseconds. */
  handshakeTimeout?: number;
  presence?: boolean;
  onIncompatible?: (policy: CompatibilityPolicy) => void;
  onCompatibilityUnknown?: () => void;
  random?: () => number;
  schedule?: (callback: () => void, delay: number) => ReturnType<typeof setTimeout>;
}) {
  const services = yield* Effect.context<never>();
  const runSync = Effect.runSyncWith(services);
  const runFork = Effect.runForkWith(services);
  function close(scope: Scope.Closeable | undefined) {
    // A deadline can close its own scope. Do not synchronously wait for that fiber to exit.
    if (scope) runFork(Scope.close(scope, Exit.void));
  }
  function later(scope: Scope.Scope, wait: Effect.Effect<void>, callback: () => void) {
    return runSync(
      wait.pipe(
        Effect.andThen(Effect.sync(callback)),
        Effect.forkIn(scope, { startImmediately: true }),
      ),
    );
  }
  let lifetime: Scope.Closeable | undefined;
  let state: RealtimeConnectionState = "disconnected";
  let socket: RealtimeTransport | undefined;
  let attemptScope: Scope.Closeable | undefined;
  let timeout: Fiber.Fiber<void> | undefined;
  let silence: Fiber.Fiber<void> | undefined;
  let heardAt = 0;
  let failTransport: (() => void) | undefined;
  let activity: "active" | "away" | undefined;
  let actorIds: string[] = [];
  let views: RealtimeView[] = [];
  function send(value: RealtimeClientMessage) {
    if (state !== "connected") return;
    if (!presence && value.type !== "viewing") return;
    try {
      socket?.send?.(JSON.stringify(value));
    } catch {
      failTransport?.();
    }
  }
  function sendViews() {
    send({ type: "viewing", views });
  }
  function sendActivity() {
    if (activity !== undefined) send({ type: "presence.activity", activity });
  }
  /** 
efresh asks the server to resend every watched state; otherwise it sends what changed. */
  function sendWatch(refresh = false) {
    send(
      refresh
        ? { type: "presence.watch", actorIds, refresh }
        : { type: "presence.watch", actorIds },
    );
  }
  function transition(event: RealtimeConnectionEvent) {
    const next = realtimeConnectionMachine.next(state, event);
    if (next === null) return false;
    state = next;
    return true;
  }
  function stop(clearWatch = true) {
    if (clearWatch) {
      actorIds = [];
      views = [];
    }
    transition("disconnect");
    const previous = lifetime;
    lifetime = undefined;
    socket = undefined;
    failTransport = undefined;
    close(previous);
    attemptScope = undefined;
    timeout = undefined;
    silence = undefined;
  }
  /** Ends the socket as lost when nothing arrived for `realtimeSilenceMs`; the retry resyncs. */
  function watchSilence() {
    if (state !== "connected") return;
    const left = heardAt + realtimeSilenceMs - runSync(Clock.currentTimeMillis);
    if (left <= 0) failTransport?.();
    else if (attemptScope)
      silence ??= later(attemptScope, Effect.sleep(left), () => {
        silence = undefined;
        watchSilence();
      });
  }
  return {
    /**
     * Checks at once that a connected socket heard from the server recently. Call it when timers
     * may have stopped: on wake, when the page shows again, or when the network returns.
     */
    checkLiveness() {
      watchSilence();
    },
    setPresenceActivity(value: z.input<typeof presenceActivityInput>) {
      const next = presenceActivityInput.strict().parse(value).activity;
      if (activity === next) return;
      activity = next;
      sendActivity();
    },
    watchPresence(value: { actorIds: string[]; refresh?: boolean }) {
      const input = presenceWatchInput.strict().parse(value);
      const next = [...new Set(input.actorIds)].sort();
      if (!input.refresh && JSON.stringify(actorIds) === JSON.stringify(next)) return;
      actorIds = next;
      sendWatch(input.refresh);
    },
    /**
     * Sets what this connection views in front. Each connection announces it again once ready,
     * so a server that kept no state for the new socket learns it.
     */
    setViewing(value: { views: RealtimeView[] }) {
      const next = viewingInput.strict().parse(value).views;
      if (JSON.stringify(views) === JSON.stringify(next)) return;
      views = next;
      sendViews();
    },
    disconnect() {
      const wasActive = state !== "disconnected" || lifetime !== undefined;
      stop();
      if (wasActive) emit({ type: "status", status: "disconnected" });
    },
    connect(value: { organizationId: string | null }) {
      const { organizationId } = realtimeConnectInput.strict().parse(value);
      stop(lifetime !== undefined);
      const session = Scope.makeUnsafe();
      lifetime = session;
      const currentSession = () => lifetime === session && session.state._tag !== "Closed";
      let backoff = runSync(Schedule.toStep(reconnectBackoff));
      let cursor: string | undefined;
      function open() {
        if (!currentSession() || !transition("connect")) return;
        const scope = runSync(Scope.fork(session));
        attemptScope = scope;
        const live = () => currentSession() && scope.state._tag !== "Closed";
        emit({ type: "status", status: "connecting" });
        if (!live()) return;
        const url = new URL("/api/v1/realtime", origin);
        url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
        url.searchParams.set("apiProtocol", String(apiProtocol));
        if (organizationId !== null) url.searchParams.set("organizationId", organizationId);
        if (presence) url.searchParams.set("presence", "1");
        if (cursor) url.searchParams.set("resume", cursor);
        function end(forbidden = false) {
          if (!live()) return;
          if (!transition(forbidden ? "forbidden" : "lost")) return;
          socket = undefined;
          failTransport = undefined;
          close(scope);
          timeout = undefined;
          silence = undefined;
          emit({ type: "status", status: forbidden ? "forbidden" : "disconnected" });
          if (!forbidden && currentSession()) {
            const [, duration] = runSync(backoff(runSync(Clock.currentTimeMillis), undefined));
            const delay = Duration.toMillis(duration) * (0.5 + random() * 0.5);
            const wait = schedule
              ? Effect.callback<void>((resume) => {
                  const timer = schedule(() => resume(Effect.void), delay);
                  return Effect.sync(() => clearTimeout(timer));
                })
              : Effect.sleep(delay);
            later(session, wait, open);
          }
        }
        let current: RealtimeTransport | undefined;
        let pendingReady: Extract<RealtimeUpdate, { type: "ready" }> | undefined;
        function completeReady(
          event: Extract<RealtimeUpdate, { type: "ready" }>,
          wasConnected: boolean,
        ) {
          if (!wasConnected) {
            sendActivity();
            if (actorIds.length > 0) sendWatch();
            if (views.length > 0) sendViews();
            if (!live() || state !== "connected" || socket !== current) return;
          }
          backoff = runSync(Schedule.toStep(reconnectBackoff));
          emit(event);
          if (!live()) return;
          // Taken only once the event reached the listener, which then holds what came before.
          if (event.cursor) cursor = event.cursor;
          if (state === "connected" && socket === current)
            emit({ type: "status", status: "connected" });
          if (live()) watchSilence();
        }
        function message(text: string) {
          if (!live() || !realtimeConnectionMachine.canFire(state, "ready")) return;
          try {
            const frame: unknown = JSON.parse(text);
            const result = realtimeMessage.safeParse(frame);
            if (!result.success) {
              if (compatibilityFrame.safeParse(frame).success) {
                stop();
                emit({ type: "status", status: "disconnected" });
                onCompatibilityUnknown?.();
              }
              return;
            }
            const event = result.data;
            if ((event.type === "ready" || event.type === "heartbeat") && !event.compatibility) {
              stop();
              emit({ type: "status", status: "disconnected" });
              onCompatibilityUnknown?.();
              return;
            }
            if (
              (event.type === "ready" || event.type === "heartbeat") &&
              event.compatibility &&
              !supportsApiProtocol(event.compatibility, apiProtocol)
            ) {
              stop();
              emit({ type: "status", status: "disconnected" });
              onIncompatible?.(event.compatibility);
              return;
            }
            heardAt = runSync(Clock.currentTimeMillis);
            if (event.type === "heartbeat") {
              if (state === "connected" && event.cursor) cursor = event.cursor;
              watchSilence();
              return;
            }
            if (
              (event.type === "change" || event.type === "presence") &&
              event.organizationId !== organizationId
            )
              return;
            if (event.type === "ready") {
              const wasConnected = state === "connected";
              if (!transition("ready")) return;
              if (timeout) runSync(Fiber.interrupt(timeout));
              timeout = undefined;
              if (!wasConnected && current === undefined) {
                pendingReady = event;
                return;
              }
              completeReady(event, wasConnected);
              return;
            }
            emit(event);
            if (!live()) return;
            // Taken only once the event reached the listener, which then holds what came before.
            if (event.type !== "presence" && event.cursor) cursor = event.cursor;
            if (live()) watchSilence();
          } catch {
            /* Ignore malformed wire data. */
          }
        }
        try {
          current = runSync(
            Effect.acquireRelease(
              Effect.sync(() => openTransport(url, { message, end, isCurrent: live })),
              (transport) =>
                Effect.sync(() => transport.close()).pipe(Effect.catchDefect(() => Effect.void)),
            ).pipe(Scope.provide(scope)),
          );
          if (!live()) return;
          socket = current;
          failTransport = () => end();
        } catch {
          end();
          return;
        }
        if (pendingReady) {
          const event = pendingReady;
          pendingReady = undefined;
          completeReady(event, false);
        }
        if (handshakeTimeout !== undefined && state === "connecting")
          timeout = later(scope, Effect.sleep(handshakeTimeout), () => end());
      }
      open();
    },
  };
});

export function createRealtimeConnection(options: Parameters<typeof makeRealtimeConnection>[0]) {
  return Effect.runSync(makeRealtimeConnection(options));
}
