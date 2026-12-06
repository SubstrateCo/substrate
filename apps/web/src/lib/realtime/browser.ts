import {
  createRealtimeConnection,
  type RealtimeAPI,
  type RealtimeUpdate,
} from "@substrate/contracts/realtime";

import { z } from "zod";

const wireText = z.string().max(64 * 1024);

export interface BrowserRealtimeSocket {
  onmessage: ((event: MessageEvent) => void) | null;
  onclose: ((event: CloseEvent) => void) | null;
  onerror: ((event: Event) => void) | null;
  close(): void;
  send(text: string): void;
}

/** Calls `check` when the page shows again or the network returns; returns a function that stops. */
function watchPageWake(check: () => void) {
  const visible = () => {
    if (document.visibilityState === "visible") check();
  };
  document.addEventListener("visibilitychange", visible);
  window.addEventListener("online", check);
  return () => {
    document.removeEventListener("visibilitychange", visible);
    window.removeEventListener("online", check);
  };
}

export function createBrowserRealtime({
  origin = window.location.origin,
  createSocket = (url) => new WebSocket(url),
  random,
  schedule,
  watchWake = watchPageWake,
}: {
  origin?: string;
  createSocket?: (url: URL) => BrowserRealtimeSocket;
  random?: () => number;
  schedule?: (callback: () => void, delay: number) => ReturnType<typeof setTimeout>;
  watchWake?: (check: () => void) => () => void;
} = {}): RealtimeAPI {
  let stopWake: (() => void) | undefined;
  const listeners = new Set<(event: RealtimeUpdate) => void>();
  const connection = createRealtimeConnection({
    origin,
    presence: true,
    emit: (event) => {
      for (const listener of listeners) listener(event);
    },
    handshakeTimeout: 10_000,
    random,
    schedule,
    open(url, { message, end }) {
      const socket = createSocket(url);
      socket.onmessage = ({ data }: MessageEvent) => {
        const text = wireText.safeParse(data);
        if (text.success) message(text.data);
      };
      socket.onclose = ({ code }) => end(code === 1008 || code === 4401 || code === 4403);
      // Browsers report handshake failures as opaque network errors. Close owns retry policy.
      socket.onerror = () => {
        socket.close();
      };
      return socket;
    },
  });
  return {
    onEvent(callback) {
      listeners.add(callback);
      return () => {
        listeners.delete(callback);
      };
    },
    async disconnect() {
      stopWake?.();
      stopWake = undefined;
      connection.disconnect();
    },
    async connect(input) {
      // Timers may not run while the page is hidden or the machine sleeps.
      stopWake ??= watchWake(() => connection.checkLiveness());
      connection.connect(input);
    },
    async setPresenceActivity(input) {
      connection.setPresenceActivity(input);
    },
    async watchPresence(input) {
      connection.watchPresence(input);
    },
    async setViewing(input) {
      connection.setViewing(input);
    },
  };
}
