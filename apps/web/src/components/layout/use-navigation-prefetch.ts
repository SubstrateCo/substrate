import { useQueryClient } from "@tanstack/react-query";

import { useEffect, useMemo } from "react";

import { navigationPrefetch } from "@/lib/navigation/intent-prefetch";
import { contactOptions, companyOptions } from "@/queries/contacts/options";
import { dealOptions } from "@/queries/crm/options";
import { messagesQueryOptions } from "@/queries/messaging/options";
import { projectQueryOptions, taskQueryOptions } from "@/queries/tasks/options";

export type NavigationIntent = {
  organizationId: string;
  kind: "conversation" | "project" | "task" | "contact" | "company" | "deal";
  id: string;
  enabled?: boolean;
};

/** Call only for access-resolved records. Never infer access from a URL. */
export function useNavigationPrefetch(
  organizationId: string,
  kind: NavigationIntent["kind"],
  id: string,
  enabled: boolean,
) {
  const client = useQueryClient();
  const intent = useMemo(() => {
    if (!enabled) return;
    const prefetch = navigationPrefetch(client);
    switch (kind) {
      case "conversation":
        return prefetch(messagesQueryOptions(organizationId, id));
      case "project":
        return prefetch(projectQueryOptions(organizationId, id));
      case "task":
        return prefetch(taskQueryOptions(organizationId, id));
      case "contact":
        return prefetch(contactOptions(organizationId, id));
      case "company":
        return prefetch(companyOptions(organizationId, id));
      case "deal":
        return prefetch(dealOptions(organizationId, id));
    }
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
