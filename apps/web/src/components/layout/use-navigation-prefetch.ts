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
    let hovered = false;
    let focused = false;
    let selected = false;
    const update = () => {
      if (hovered || focused || selected) intent?.enter();
      else intent?.leave();
    };
    return {
      select: (value: boolean) => {
        selected = value;
        update();
      },
      onMouseEnter: () => {
        hovered = true;
        update();
      },
      onMouseLeave: () => {
        hovered = false;
        update();
      },
      onFocus: () => {
        focused = true;
        update();
      },
      onBlur: () => {
        focused = false;
        update();
      },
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
