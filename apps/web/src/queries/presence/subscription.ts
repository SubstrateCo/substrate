import {
  presenceReconnectGraceMs,
  presenceWatchLimit,
  type PresenceState,
} from "@substrate/contracts/presence";
import type { RealtimeAPI, RealtimeUpdate } from "@substrate/contracts/realtime";

import type { QueryClient } from "@tanstack/react-query";

import { queryKeys } from "@/queries/keys";

export type PresenceSnapshot = Readonly<Partial<Record<string, PresenceState>>>;
export type PresencePriority = "background" | "foreground" | "self";

export function selectActorPresence<T>(
  snapshot: Readonly<Partial<Record<string, T>>>,
  actorIds: readonly string[],
) {
  const selected: Partial<Record<string, T>> = {};
  for (const actorId of actorIds) {
    const state = snapshot[actorId];
    if (state !== undefined) selected[actorId] = state;
  }
  return selected;
}

/** One replacement subscription for all mounted presence surfaces. */
export function createPresenceSubscription({
  queryClient,
  organizationId,
  schedule = queueMicrotask,
}: {
  queryClient: QueryClient;
  organizationId: string;
  schedule?: (callback: () => void) => void;
}) {
  const key = queryKeys.presenceSnapshot(organizationId);
  const registrations = new Map<
    symbol,
    {
      actorIds: readonly string[];
      priority: PresencePriority;
    }
  >();
  let bridge: Pick<RealtimeAPI, "watchPresence"> | undefined;
  let ready = false;
  let hidden = false;
  let disposed = false;
  let queued = false;
  let watched = new Set<string>();
  let failed = false;
  let generation = 0;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  const cancelExpiry = () => {
    clearTimeout(expiry);
    expiry = undefined;
  };
  const clear = () => {
    cancelExpiry();
    queryClient.setQueryData<PresenceSnapshot>(key, {});
  };

  const watching = () => ready && !hidden && !disposed;
  function replace(force = false, refresh = false) {
    if (!watching() || !bridge?.watchPresence) return;
    const ranked = (["self", "foreground", "background"] as const).flatMap((priority) =>
      [...registrations.values()]
        .filter((registration) => registration.priority === priority)
        .flatMap((registration) => registration.actorIds)
        .sort(),
    );
    const next = [...new Set(ranked)].slice(0, presenceWatchLimit).sort();
    const same = next.length === watched.size && next.every((id) => watched.has(id));
    if (!force && !failed && same) return;
    failed = false;
    watched = new Set(next);
    const attempt = ++generation;
    if (force && expiry === undefined) clear();
    else {
      queryClient.setQueryData<PresenceSnapshot>(key, (previous = {}) =>
        selectActorPresence(previous, next),
      );
    }
    const request: Parameters<NonNullable<RealtimeAPI["watchPresence"]>>[0] = { actorIds: next };
    if (refresh) request.refresh = true;
    void bridge.watchPresence(request).catch(() => {
      if (!disposed && attempt === generation) {
        failed = true;
        clear();
      }
    });
  }

  function enqueue() {
    if (queued || hidden) return;
    queued = true;
    schedule(() => {
      queued = false;
      replace();
    });
  }

  return {
    setHidden(next: boolean) {
      if (disposed || hidden === next) return;
      hidden = next;
      if (!hidden) {
        // A quick hide/show may be coalesced by the transport. Ask for a fresh snapshot.
        replace(false, true);
        return;
      }
      if (!watched.size) return;
      watched.clear();
      generation++;
      clear();
      // Also replace the transport's reconnect list while offline.
      void bridge?.watchPresence?.({ actorIds: [] }).catch(() => {});
    },
    register(actorIds: readonly string[], priority: PresencePriority = "background") {
      const token = Symbol();
      registrations.set(token, { actorIds, priority });
      enqueue();
      return () => {
        registrations.delete(token);
        enqueue();
      };
    },
    refresh() {
      replace(true, true);
    },
    attach(transport: Pick<RealtimeAPI, "watchPresence">) {
      bridge = transport;
      generation++;
      ready = false;
      clear();
      return () => {
        bridge = undefined;
        generation++;
        ready = false;
        clear();
      };
    },
    receive(event: RealtimeUpdate) {
      if (disposed) return;
      if (event.type === "ready") {
        ready = true;
        if (event.replay?.changes.some((change) => change.domain === "access")) clear();
        replace(true, expiry !== undefined);
      } else if (event.type === "status" && event.status !== "connected") {
        ready = false;
        if (event.status === "forbidden") clear();
        else if (expiry === undefined && watched.size)
          expiry = setTimeout(clear, presenceReconnectGraceMs);
      } else if (
        event.type === "change" &&
        event.domain === "access" &&
        event.organizationId === organizationId
      ) {
        clear();
      } else if (
        event.type === "presence" &&
        watching() &&
        event.organizationId === organizationId
      ) {
        if (failed) return;
        const previous = queryClient.getQueryData<PresenceSnapshot>(key);
        // The first watch on a new socket returns all authorized actors, including unchanged ones.
        let next: Partial<Record<string, PresenceState>> | undefined;
        if (expiry !== undefined) {
          cancelExpiry();
          next = {};
        }
        for (const [actorId, state] of event.entries) {
          if (!watched.has(actorId)) continue;
          if ((next ?? previous)?.[actorId] !== state) {
            next ??= { ...previous };
            next[actorId] = state;
          }
        }
        if (next) queryClient.setQueryData(key, next);
      }
    },
    dispose() {
      disposed = true;
      registrations.clear();
      bridge = undefined;
      clear();
    },
  };
}
