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
    isOpen: (organizationId: string | null) =>
      current?.organizationId === organizationId && current.socket !== "forbidden",
    /** Starts tracking a connection. Updates from an earlier connection are ignored. */
    open(organizationId: string | null) {
      const connection: Connection = { organizationId, socket: "connecting", health: "syncing" };
      current = connection;
      notify();
      return {
        update(change: Partial<Omit<Connection, "organizationId">>) {
          if (current !== connection) return;
          Object.assign(connection, change);
          if (change.socket && change.socket !== "connected") connection.health = "syncing";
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
