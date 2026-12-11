import type { CompatibilityPolicy } from "@substrate/contracts/compatibility";
import type { RealtimeAPI, RealtimeUpdate } from "@substrate/contracts/realtime";
import { createRealtimeConnection } from "@substrate/realtime-client";

import { z } from "zod";

export interface RealtimeSocket {
  onmessage: ((event: MessageEvent) => void) | null;
  onclose: ((event: CloseEvent) => void) | null;
  onerror: ((event: Event) => void) | null;
  close(): void;
}

export function createAuthenticatedRealtime({
  baseURL,
  native,
  origin,
  getCookie,
  createSocket,
  onIncompatible,
  isCompatible = () => true,
  recheckCompatibility,
}: {
  baseURL: string;
  native: boolean;
  origin: string;
  getCookie: () => Promise<string>;
  createSocket: (url: string, headers?: Record<string, string>) => RealtimeSocket;
  onIncompatible?: (policy: CompatibilityPolicy) => void;
  isCompatible?: () => boolean;
  recheckCompatibility?: () => Promise<void>;
}): RealtimeAPI {
  const listeners = new Set<(event: RealtimeUpdate) => void>();
  let cookie = "";
  let generation = 0;
  let checkingFailure: Promise<void> | undefined;
  function recheckFailure() {
    if (!recheckCompatibility || checkingFailure) return;
    const current = generation;
    checkingFailure = Promise.resolve()
      .then(recheckCompatibility)
      .then(() => {
        if (current === generation && !isCompatible()) connection.disconnect();
      })
      .catch(() => {
        if (current === generation) connection.disconnect();
      })
      .finally(() => {
        checkingFailure = undefined;
      });
  }
  const connection = createRealtimeConnection({
    origin: baseURL,
    handshakeTimeout: 10_000,
    onIncompatible,
    onCompatibilityUnknown: recheckFailure,
    emit(event) {
      for (const listener of listeners) listener(event);
    },
    open(url, { message, end }) {
      // Keep the shared retry backoff, but open no sockets while policy is unknown.
      if (checkingFailure || !isCompatible()) throw new Error("Checking app compatibility.");
      url.pathname = "/api/mobile/realtime";
      let socket: RealtimeSocket;
      try {
        socket = createSocket(
          url.toString(),
          native ? { Cookie: cookie, Origin: origin } : undefined,
        );
      } catch (error) {
        recheckFailure();
        throw error;
      }
      let ended = false;
      function finish(forbidden = false) {
        if (ended) return;
        ended = true;
        if (!forbidden) recheckFailure();
        end(forbidden);
      }
      socket.onmessage = ({ data }) => {
        if (ended) return;
        const text = z
          .string()
          .max(64 * 1024)
          .safeParse(data);
        if (text.success) message(text.data);
      };
      socket.onclose = ({ code }) => finish(code === 1008 || code === 4401 || code === 4403);
      socket.onerror = () => {
        finish();
        socket.close();
      };
      return {
        close() {
          ended = true;
          socket.close();
        },
      };
    },
  });
  return {
    onEvent(callback) {
      listeners.add(callback);
      return () => {
        listeners.delete(callback);
      };
    },
    async connect(input) {
      if (!isCompatible()) return;
      const current = ++generation;
      const storedCookie = native ? await getCookie() : "";
      if (current !== generation || !isCompatible()) return;
      cookie = storedCookie;
      connection.connect(input);
    },
    async disconnect() {
      generation++;
      cookie = "";
      connection.disconnect();
    },
  };
}
