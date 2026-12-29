import { useQueryClient } from "@tanstack/react-query";

import { useEffect, useMemo } from "react";

import {
  prefetchNavigationIntent,
  type NavigationIntent,
} from "@/queries/navigation/intent-prefetch";

/** Call only for access-resolved records. Never infer access from a URL. */
export function useNavigationPrefetch(
  organizationId: string,
  kind: NavigationIntent["kind"],
  id: string,
  enabled: boolean,
  selected = false,
) {
  const client = useQueryClient();
  const intent = useMemo(() => {
    if (!enabled) return;
    return prefetchNavigationIntent(client, organizationId, kind, id);
  }, [client, organizationId, kind, id, enabled]);
  useEffect(() => () => intent?.dispose(), [intent]);

  const handlers = useMemo(() => {
    const active = { hovered: false, focused: false, selected: false };
    const update = (source: keyof typeof active, value: boolean) => {
      active[source] = value;
      if (active.hovered || active.focused || active.selected) intent?.enter();
      else intent?.leave();
    };
    return {
      select: (value: boolean) => update("selected", value),
      onMouseEnter: () => update("hovered", true),
      onMouseLeave: () => update("hovered", false),
      onFocus: () => update("focused", true),
      onBlur: () => update("focused", false),
      onClick: () => intent?.commit(),
      // Router's route-wide intent preload would bypass this budget and cancellation.
      preload: false as const,
    };
  }, [intent]);
  useEffect(() => {
    handlers.select(selected);
  }, [handlers, selected]);
  const { select: _select, ...events } = handlers;
  return events;
}
