import { skipToken, useQuery } from "@tanstack/react-query";

import { useContext, useEffect } from "react";

import { PresenceContext } from "./presence-context";
import { queryKeys } from "@/queries/keys";
import type { PresencePriority, PresenceSnapshot } from "@/queries/presence/subscription";

export function usePresenceTransport() {
  return useContext(PresenceContext)?.subscription;
}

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
  const { data } = useQuery<PresenceSnapshot>({
    queryKey: queryKeys.presenceSnapshot(context?.organizationId ?? ""),
    queryFn: skipToken,
  });
  return context ? (data ?? {}) : {};
}
