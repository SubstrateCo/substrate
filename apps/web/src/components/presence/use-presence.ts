import { skipToken, useQuery } from "@tanstack/react-query";

import { createContext, useCallback, useContext, useEffect } from "react";

import { queryKeys } from "@/queries/keys";
import {
  selectActorPresence,
  type createPresenceSubscription,
  type PresenceCallsSnapshot,
  type PresencePriority,
  type PresenceSnapshot,
} from "@/queries/presence/subscription";

export const PresenceContext = createContext<{
  organizationId: string;
  subscription: ReturnType<typeof createPresenceSubscription>;
} | null>(null);

/** Connected surfaces supply actor IDs; visual avatars never resolve identity or fetch. */
export function useActorPresence(
  actorIds: readonly string[],
  priority: PresencePriority = "background",
) {
  const context = useContext(PresenceContext);
  const ids = [...new Set(actorIds)].sort().join(",");
  useEffect(
    () => context?.subscription.register(ids ? ids.split(",") : [], priority),
    [context, ids, priority],
  );
  const select = useCallback(
    (snapshot: PresenceSnapshot) => selectActorPresence(snapshot, ids ? ids.split(",") : []),
    [ids],
  );
  const { data } = useQuery({
    queryKey: queryKeys.presenceSnapshot(context?.organizationId ?? ""),
    queryFn: skipToken,
    select,
  });
  return context ? (data ?? {}) : {};
}

/**
 * Which of these actors are in a call. It reads only: the surface's `useActorPresence` watches the
 * same actors, and an actor nobody watches never shows in a call.
 */
export function useActorCalls(actorIds: readonly string[]) {
  const context = useContext(PresenceContext);
  const ids = [...new Set(actorIds)].sort().join(",");
  const select = useCallback(
    (snapshot: PresenceCallsSnapshot) => selectActorPresence(snapshot, ids ? ids.split(",") : []),
    [ids],
  );
  const { data } = useQuery({
    queryKey: queryKeys.presenceCalls(context?.organizationId ?? ""),
    queryFn: skipToken,
    select,
  });
  return context ? (data ?? {}) : {};
}
