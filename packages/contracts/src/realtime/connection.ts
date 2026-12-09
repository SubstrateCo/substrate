import { apiProtocol, supportsApiProtocol, type CompatibilityPolicy } from "../compatibility.ts";
import {
  realtimeConnectionMachine,
  type RealtimeConnectionEvent,
  type RealtimeConnectionState,
} from "./connection-machine.ts";
import {
  presenceActivityInput,
  presenceWatchInput,
  realtimeConnectInput,
  viewingInput,
} from "./ipc.ts";
import {
  realtimeMessage,
  realtimeSilenceMs,
  type RealtimeClientMessage,
  type RealtimeUpdate,
  type RealtimeView,
} from "./protocol.ts";
import { z } from "zod";

const compatibilityFrame = z.object({ type: z.enum(["ready", "heartbeat"]) });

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
 * state transitions, connect epochs, stale-socket fencing, bounded retry with jitter,
 * event validation, and ending a connected socket that stays silent for `realtimeSilenceMs`.
 */
export function createRealtimeConnection({
  origin,
  emit,
  open: openTransport,
  handshakeTimeout,
  presence = false,
  onIncompatible,
  onCompatibilityUnknown,
  random = Math.random,
  schedule = (callback, delay) => setTimeout(callback, delay),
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
  let epoch = 0;
  let attempt = 0;
  let state: RealtimeConnectionState = "disconnected";
  let socket: RealtimeTransport | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let silence: ReturnType<typeof setTimeout> | undefined;
  let heardAt = 0;
  let failTransport: (() => void) | undefined;
  let activity: "active" | "away" | undefined;
  let actorIds: string[] = [];
  let views: RealtimeView[] = [];
  let hasConnected = false;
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
    epoch++;
    if (clearWatch) {
      actorIds = [];
      views = [];
    }
    transition("disconnect");
    clearTimeout(retry);
    clearTimeout(timeout);
    clearTimeout(silence);
    silence = undefined;
    retry = undefined;
    const previous = socket;
    socket = undefined;
    failTransport = undefined;
    previous?.close();
  }
  /** Ends the socket as lost when nothing arrived for `realtimeSilenceMs`; the retry resyncs. */
  function watchSilence() {
    if (state !== "connected") return;
    const left = heardAt + realtimeSilenceMs - Date.now();
    if (left <= 0) failTransport?.();
    else
      silence ??= setTimeout(() => {
        silence = undefined;
        watchSilence();
      }, left);
  }
  return {
    /**
     * Checks at once that a connected socket heard from the server recently. Call it when timers
     * may have stopped: on wake, when the page shows again, or when the network returns.
     */
    checkLiveness() {
      watchSilence();
    },
    setPresenceActivity(value: { activity: "active" | "away" }) {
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
      stop();
      emit({ type: "status", status: "disconnected" });
    },
    connect(value: { organizationId: string | null }) {
      const { organizationId } = realtimeConnectInput.strict().parse(value);
      stop(hasConnected);
      hasConnected = true;
      const generation = epoch;
      let attempts = 0;
      // The last cursor received in this generation: a reconnect asks to resume from it. A new
      // `connect` starts a new generation, whose first connection reads everything.
      let cursor: string | undefined;
      function open() {
        if (generation !== epoch || !transition("connect")) return;
        const currentAttempt = ++attempt;
        const live = () => generation === epoch && currentAttempt === attempt;
        emit({ type: "status", status: "connecting" });
        const url = new URL("/api/v1/realtime", origin);
        url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
        url.searchParams.set("apiProtocol", String(apiProtocol));
        if (organizationId !== null) url.searchParams.set("organizationId", organizationId);
        if (presence) url.searchParams.set("presence", "1");
        if (cursor) url.searchParams.set("resume", cursor);
        function end(forbidden = false) {
          if (!live()) return;
          if (!transition(forbidden ? "forbidden" : "lost")) return;
          clearTimeout(timeout);
          clearTimeout(silence);
          silence = undefined;
          emit({ type: "status", status: forbidden ? "forbidden" : "disconnected" });
          if (!forbidden) {
            const delay =
              Math.min(30_000, 500 * 2 ** Math.min(attempts++, 6)) * (0.5 + random() * 0.5);
            retry = schedule(open, delay);
          }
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
            heardAt = Date.now();
            if (event.type === "heartbeat") {
              if (event.cursor) cursor = event.cursor;
              watchSilence();
              return;
            }
            if (
              (event.type === "change" || event.type === "presence") &&
              event.organizationId !== organizationId
            )
              return;
            emit(event);
            if (!live()) return;
            // Taken only once the event reached the listener, which then holds what came before.
            if (event.type !== "presence" && event.cursor) cursor = event.cursor;
            if (event.type === "ready") {
              const wasConnected = state === "connected";
              if (!transition("ready")) return;
              clearTimeout(timeout);
              attempts = 0;
              if (!wasConnected) {
                sendActivity();
                if (actorIds.length > 0) sendWatch();
                if (views.length > 0) sendViews();
              }
              if (live() && state === "connected" && socket === current)
                emit({ type: "status", status: "connected" });
            }
            if (live()) watchSilence();
          } catch {
            /* Ignore malformed wire data. */
          }
        }
        let current: RealtimeTransport;
        try {
          current = openTransport(url, { message, end, isCurrent: live });
          socket = current;
          failTransport = () => {
            if (!live()) return;
            socket = undefined;
            end();
            try {
              current.close();
            } catch {
              /* Retry is already scheduled, even if closing the failed transport also fails. */
            }
          };
        } catch {
          end();
          return;
        }
        if (handshakeTimeout !== undefined)
          timeout = setTimeout(() => {
            end();
            current.close();
          }, handshakeTimeout);
      }
      open();
    },
  };
}
