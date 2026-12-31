import { skipToken, useQuery } from "@tanstack/react-query";

import { createContext, useCallback, useContext, useEffect, useMemo } from "react";

import { queryKeys } from "@/queries/keys";
import {
  selectActorPresence,
  type createPresenceSubscription,
  type PresencePriority,
  type PresenceSnapshot,
} from "@/queries/presence/subscription";

const EMPTY_PRESENCE: PresenceSnapshot = {};

function actorIdsKey(actorIds: readonly string[]) {
  if (actorIds.length === 0) return "";
  if (actorIds.length === 1) return actorIds[0]!;
  return [...new Set(actorIds)].sort().join(",");
}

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
  const ids = actorIdsKey(actorIds);
  const actorIdList = useMemo(() => (ids ? ids.split(",") : []), [ids]);
  const active = !!context && actorIdList.length > 0;
  useEffect(() => {
    if (!context || !actorIdList.length) return;
    return context.subscription.register(actorIdList, priority);
  }, [context, actorIdList, priority]);
  const select = useCallback(
    (snapshot: PresenceSnapshot) => selectActorPresence(snapshot, actorIdList),
    [actorIdList],
  );
  const { data } = useQuery<PresenceSnapshot>({
    queryKey: queryKeys.presenceSnapshot(context?.organizationId ?? ""),
    queryFn: skipToken,
    enabled: active,
    subscribed: active,
    select: active ? select : undefined,
  });
  return active ? (data ?? EMPTY_PRESENCE) : EMPTY_PRESENCE;
}
