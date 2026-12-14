import { useQueryClient } from "@tanstack/react-query";

import { useEffect, useMemo } from "react";

import { navigationPrefetch } from "@/lib/navigation/intent-prefetch";
import { messagesQueryOptions } from "@/queries/messaging/options";
import { projectQueryOptions } from "@/queries/tasks/options";

/** Call only for records from the current workspace's access-resolved navigation list. */
export function useNavigationPrefetch(
  organizationId: string,
  kind: "conversation" | "project",
  id: string,
  enabled: boolean,
) {
  const client = useQueryClient();
  const intent = useMemo(() => {
    if (!enabled) return;
    const prefetch = navigationPrefetch(client);
    return kind === "conversation"
      ? prefetch(messagesQueryOptions(organizationId, id))
      : prefetch(projectQueryOptions(organizationId, id));
  }, [client, organizationId, kind, id, enabled]);
  useEffect(() => () => intent?.dispose(), [intent]);

  return useMemo(() => {
    let hovered = false;
    let focused = false;
    const update = () => {
      if (hovered || focused) intent?.enter();
      else intent?.leave();
    };
    return {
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
}
