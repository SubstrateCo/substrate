import type { RealtimeAPI, RealtimeStatus, RealtimeUpdate } from "@substrate/contracts/realtime";

const relayChannel = "substrate-realtime-relay";

type RelayMessage = { type: "update"; update: RealtimeUpdate } | { type: "status-request" };

/** Forwards the workspace window's realtime updates to the meeting window. */
export function createRealtimeRelaySource(currentStatus: () => RealtimeStatus) {
  const channel = new BroadcastChannel(relayChannel);
  const post = (message: RelayMessage) => channel.postMessage(message);
  channel.onmessage = ({ data }: MessageEvent<RelayMessage>) => {
    if (data.type === "status-request")
      post({ type: "update", update: { type: "status", status: currentStatus() } });
  };
  return {
    send: (update: RealtimeUpdate) => post({ type: "update", update }),
    close: () => channel.close(),
  };
}

/**
 * Receives realtime updates from the workspace window. The desktop app keeps one native realtime
 * connection, owned by the workspace window, so the meeting window does not open its own.
 */
export function createRelayedRealtime(): RealtimeAPI {
  const channel = new BroadcastChannel(relayChannel);
  const listeners = new Set<(event: RealtimeUpdate) => void>();
  channel.onmessage = ({ data }: MessageEvent<RelayMessage>) => {
    if (data.type !== "update") return;
    for (const listener of listeners) listener(data.update);
  };
  return {
    onEvent(callback) {
      listeners.add(callback);
      return () => {
        listeners.delete(callback);
      };
    },
    async connect() {
      channel.postMessage({ type: "status-request" } satisfies RelayMessage);
    },
    async disconnect() {
      channel.close();
    },
  };
}
