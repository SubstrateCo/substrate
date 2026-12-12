import { presenceWatchLimit, type PresenceState } from "@substrate/contracts/presence";
import type { RealtimeAPI, RealtimeUpdate } from "@substrate/contracts/realtime";

import type { QueryClient } from "@tanstack/react-query";

import { queryKeys } from "@/queries/keys";

export type PresenceSnapshot = Readonly<Partial<Record<string, PresenceState>>>;
/** The watched actors who are in a call. An actor who is not has no entry. */
export type PresenceCallsSnapshot = Readonly<Partial<Record<string, true>>>;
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
  const callsKey = queryKeys.presenceCalls(organizationId);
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
  let watched: string[] = [];
  let generation = 0;
  const clear = () => {
    queryClient.setQueryData<PresenceSnapshot>(key, {});
    queryClient.setQueryData<PresenceCallsSnapshot>(callsKey, {});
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
    if (!force && next.length === watched.length && next.every((id, i) => id === watched[i]))
      return;
    watched = next;
    const attempt = ++generation;
    if (force) clear();
    else {
      queryClient.setQueryData<PresenceSnapshot>(key, (previous = {}) =>
        selectActorPresence(previous, next),
      );
      queryClient.setQueryData<PresenceCallsSnapshot>(callsKey, (previous = {}) =>
        selectActorPresence(previous, next),
      );
    }
    const request: Parameters<NonNullable<RealtimeAPI["watchPresence"]>>[0] = { actorIds: next };
    if (refresh) request.refresh = true;
    void bridge.watchPresence(request).catch(() => {
      if (!disposed && attempt === generation) clear();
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
      if (!watched.length) return;
      watched = [];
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
        replace(true);
      } else if (event.type === "status" && event.status !== "connected") {
        ready = false;
        clear();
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
        const previous = queryClient.getQueryData<PresenceSnapshot>(key);
        const previousCalls = queryClient.getQueryData<PresenceCallsSnapshot>(callsKey);
        let next: Partial<Record<string, PresenceState>> | undefined;
        let nextCalls: Partial<Record<string, true>> | undefined;
        const calls = new Set(event.calls);
        for (const [actorId, state] of event.entries) {
          if (!watched.includes(actorId)) continue;
          if ((next ?? previous)?.[actorId] !== state) {
            next ??= { ...previous };
            next[actorId] = state;
          }
          const inCall = calls.has(actorId);
          if (Boolean((nextCalls ?? previousCalls)?.[actorId]) === inCall) continue;
          nextCalls ??= { ...previousCalls };
          if (inCall) nextCalls[actorId] = true;
          else delete nextCalls[actorId];
        }
        if (next) queryClient.setQueryData(key, next);
        if (nextCalls) queryClient.setQueryData(callsKey, nextCalls);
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
