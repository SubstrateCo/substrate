import type { PresenceState } from "@substrate/contracts/presence";

import { useCallback, useEffect, useSyncExternalStore } from "react";

import { presenceHub } from "./presence-hub";

/**
 * The presence of the people a screen shows, by actor ID. Showing them watches them; a screen
 * that closes stops watching. Agents have no presence, so pass people only.
 */
export function usePresence(actorIds: readonly (string | null | undefined)[]) {
  const ids = [...new Set(actorIds.filter((id): id is string => !!id))].sort().join(",");
  useEffect(() => (ids ? presenceHub.register(ids.split(",")) : undefined), [ids]);
  const snapshot = useCallback(
    () =>
      ids
        ? ids
            .split(",")
            .map((id) => `${id}:${presenceHub.state(id)}`)
            .join(",")
        : "",
    [ids],
  );
  const value = useSyncExternalStore((listener) => presenceHub.subscribe(listener), snapshot);
  const states: Record<string, PresenceState | "unknown"> = {};
  for (const entry of value ? value.split(",") : []) {
    const [id, state] = entry.split(":");
    // SAFETY: the snapshot above writes each state as the hub returned it.
    states[id!] = state as PresenceState | "unknown";
  }
  return states;
}

/** Whether the workspace connection dropped and is trying again. */
export function useReconnecting() {
  return useSyncExternalStore(
    (listener) => presenceHub.subscribe(listener),
    () => presenceHub.reconnecting(),
  );
}

/** Whether realtime hints keep the cache current now; agent work polls while they do not. */
export function useRealtimeLive() {
  return useSyncExternalStore(
    (listener) => presenceHub.subscribe(listener),
    () => presenceHub.live(),
  );
}

/**
 * Tells the server that this conversation or thread is open in front, while the screen shows it.
 * A read started with `viewing` keeps its lease alive through the connection, so messages that
 * arrive while the person reads count as read and do not notify.
 */
export function useViewing(conversationId: string, threadId?: string) {
  useEffect(
    () => presenceHub.view(threadId ? { conversationId, threadId } : { conversationId }),
    [conversationId, threadId],
  );
}
