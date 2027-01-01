import type { RealtimeStatus } from "@substrate/contracts/realtime";

import { onlineManager } from "@tanstack/react-query";

import { useSyncExternalStore } from "react";

import type { RealtimeHealth } from "./cache";
import { createStoreListeners } from "@/lib/store-listeners";

const subscribeOnline = (notify: () => void) => onlineManager.subscribe(notify);
const isOnline = () => onlineManager.isOnline();

export function useOnline() {
  return useSyncExternalStore(subscribeOnline, isOnline, () => true);
}

interface Connection {
  organizationId: string | null;
  socket: RealtimeStatus;
  health: RealtimeHealth;
  synced: boolean;
}

/**
 * Whether realtime hints keep the cache current. It is live only while the socket is connected
 * and the cache has synced since the socket last became ready; a new connection starts syncing.
 */
export function createRealtimeHealth() {
  let current: Connection | undefined;
  const { subscribe, notify } = createStoreListeners();
  /** The organization whose hints keep the cache current, or `undefined` when none do. */
  const liveOrganization = (): string | null | undefined => {
    if (current?.socket !== "connected" || current.health !== "fresh") return undefined;
    return current.organizationId;
  };
  return {
    liveOrganization,
    isLive: (organizationId: string | null) => liveOrganization() === organizationId,
    /**
     * Whether this workspace still has a connection whose session may read: none after the
     * workspace closed (sign-out, workspace switch), and not once the server refused the socket.
     */
    isOpen: (organizationId: string) =>
      current?.organizationId === organizationId && current.socket !== "forbidden",
    /** Gives the first connected sync up to 250 ms to take over a read receipt's refresh. */
    deferReadFallback(organizationId: string, fallback: () => void) {
      const connection = current;
      if (!connection || connection.organizationId !== organizationId) return false;
      const initialSync =
        connection.socket === "connected" && connection.health === "syncing" && !connection.synced;
      if (!initialSync) return false;
      const finish = (refresh: boolean) => {
        unsubscribe();
        clearTimeout(timer);
        if (refresh) fallback();
      };
      const check = () => {
        if (current !== connection || connection.socket === "forbidden") return finish(false);
        if (connection.socket !== "connected" || connection.health === "stale") return finish(true);
        if (connection.health === "fresh") finish(false);
      };
      const unsubscribe = subscribe(check);
      const timer = setTimeout(() => finish(true), 250);
      check();
      return true;
    },
    /** Starts tracking a connection. Updates from an earlier connection are ignored. */
    open(organizationId: string | null) {
      const connection: Connection = {
        organizationId,
        socket: "connecting",
        health: "syncing",
        synced: false,
      };
      current = connection;
      notify();
      return {
        update(change: Partial<Pick<Connection, "socket" | "health">>) {
          if (current !== connection) return;
          Object.assign(connection, change);
          if (change.socket && change.socket !== "connected") connection.health = "syncing";
          if (connection.socket === "connected" && connection.health === "fresh")
            connection.synced = true;
          notify();
        },
        close() {
          if (current !== connection) return;
          current = undefined;
          notify();
        },
      };
    },
    subscribe,
  };
}

export type RealtimeHealthStore = ReturnType<typeof createRealtimeHealth>;

export const realtimeHealth = createRealtimeHealth();

/** Whether hints for this organization keep the cache current now. */
export function useRealtimeLive(organizationId: string | null | undefined) {
  return useSyncExternalStore(
    realtimeHealth.subscribe,
    () => organizationId !== undefined && realtimeHealth.isLive(organizationId),
  );
}
