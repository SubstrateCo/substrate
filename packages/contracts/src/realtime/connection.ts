import type { PresenceClientMessage } from "../presence/index.ts";
import {
  realtimeConnectionMachine,
  type RealtimeConnectionEvent,
  type RealtimeConnectionState,
} from "./connection-machine.ts";
import { presenceActivityInput, presenceWatchInput, realtimeConnectInput } from "./ipc.ts";
import { realtimeEvent, type RealtimeUpdate } from "./protocol.ts";

/** Callbacks a transport reports through. Calls from a replaced or ended socket are ignored. */
export interface RealtimeTransportHandlers {
  /** Report one decoded text frame. */
  message: (text: string) => void;
  /** Report that the socket ended. Forbidden endings do not retry. */
  end: (forbidden?: boolean) => void;
}

export interface RealtimeTransport {
  close(): void;
  send?(text: string): void;
}

/**
 * Owns the realtime connection lifecycle independent of the socket implementation:
 * state transitions, connect epochs, stale-socket fencing, bounded retry with jitter,
 * and event validation.
 */
export function createRealtimeConnection({
  origin,
  emit,
  open: openTransport,
  handshakeTimeout,
  presence = false,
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
  random?: () => number;
  schedule?: (callback: () => void, delay: number) => ReturnType<typeof setTimeout>;
}) {
  let epoch = 0;
  let attempt = 0;
  let state: RealtimeConnectionState = "disconnected";
  let socket: RealtimeTransport | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let failTransport: (() => void) | undefined;
  let activity: "active" | "away" | undefined;
  let actorIds: string[] = [];
  let hasConnected = false;
  function send(value: PresenceClientMessage) {
    if (!presence || state !== "connected") return;
    try {
      socket?.send?.(JSON.stringify(value));
    } catch {
      failTransport?.();
    }
  }
  function sendActivity() {
    if (activity !== undefined) send({ type: "presence.activity", activity });
  }
  function sendWatch() {
    send({ type: "presence.watch", actorIds });
  }
  function transition(event: RealtimeConnectionEvent) {
    const next = realtimeConnectionMachine.next(state, event);
    if (next === null) return false;
    state = next;
    return true;
  }
  function stop(clearWatch = true) {
    epoch++;
    if (clearWatch) actorIds = [];
    transition("disconnect");
    clearTimeout(retry);
    clearTimeout(timeout);
    retry = undefined;
    const previous = socket;
    socket = undefined;
    failTransport = undefined;
    previous?.close();
  }
  return {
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
      sendWatch();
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
      function open() {
        if (generation !== epoch || !transition("connect")) return;
        const currentAttempt = ++attempt;
        const live = () => generation === epoch && currentAttempt === attempt;
        emit({ type: "status", status: "connecting" });
        const url = new URL("/api/v1/realtime", origin);
        url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
        if (organizationId !== null) url.searchParams.set("organizationId", organizationId);
        if (presence) url.searchParams.set("presence", "1");
        function end(forbidden = false) {
          if (!live()) return;
          if (!transition(forbidden ? "forbidden" : "lost")) return;
          clearTimeout(timeout);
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
            const result = realtimeEvent.safeParse(JSON.parse(text));
            if (!result.success) return;
            const event = result.data;
            if (
              (event.type === "change" || event.type === "presence") &&
              event.organizationId !== organizationId
            )
              return;
            emit(event);
            if (!live()) return;
            if (event.type === "ready") {
              const wasConnected = state === "connected";
              if (!transition("ready")) return;
              clearTimeout(timeout);
              attempts = 0;
              if (!wasConnected) {
                sendActivity();
                if (actorIds.length > 0) sendWatch();
              }
              if (live() && state === "connected" && socket === current)
                emit({ type: "status", status: "connected" });
            }
          } catch {
            /* Ignore malformed wire data. */
          }
        }
        let current: RealtimeTransport;
        try {
          current = openTransport(url, { message, end });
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
