import type { RealtimeAPI, RealtimeUpdate } from "@substrate/contracts/realtime";
import { createRealtimeConnection } from "@substrate/realtime-client";

import { compatibility } from "@/api/compatibility/client";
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
  compatibilityController = compatibility,
}: {
  origin?: string;
  createSocket?: (url: URL) => BrowserRealtimeSocket;
  random?: () => number;
  schedule?: (callback: () => void, delay: number) => ReturnType<typeof setTimeout>;
  watchWake?: (check: () => void) => () => void;
  compatibilityController?: Pick<
    typeof compatibility,
    "block" | "check" | "subscribe" | "getSnapshot"
  >;
} = {}): RealtimeAPI {
  let stopWake: (() => void) | undefined;
  let stopCompatibility: (() => void) | undefined;
  let input: Parameters<RealtimeAPI["connect"]>[0] | undefined;
  let paused = false;
  const listeners = new Set<(event: RealtimeUpdate) => void>();
  const connection = createRealtimeConnection({
    origin,
    presence: true,
    onIncompatible: compatibilityController.block,
    // Opaque or malformed readiness is not an authentication failure. The shared transport
    // stays stopped; a successful bootstrap alone must not start a reconnect loop.
    onCompatibilityUnknown: () => {
      void compatibilityController.check();
    },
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
        void compatibilityController.check();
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
      input = undefined;
      stopCompatibility?.();
      stopCompatibility = undefined;
      stopWake?.();
      stopWake = undefined;
      connection.disconnect();
    },
    async connect(next) {
      input = next;
      stopCompatibility ??= compatibilityController.subscribe(() => {
        if (compatibilityController.getSnapshot().status === "incompatible") {
          paused = true;
          connection.disconnect();
        } else if (
          paused &&
          compatibilityController.getSnapshot().status === "compatible" &&
          input
        ) {
          paused = false;
          connection.connect(input);
        }
      });
      if (compatibilityController.getSnapshot().status === "incompatible") {
        paused = true;
        return;
      }
      // Timers may not run while the page is hidden or the machine sleeps.
      stopWake ??= watchWake(() => connection.checkLiveness());
      connection.connect(next);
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
