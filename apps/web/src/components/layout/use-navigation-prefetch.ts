import { useQueryClient } from "@tanstack/react-query";

import { useEffect, useMemo } from "react";

import { navigationPrefetch, type NavigationIntent } from "@/lib/navigation/intent-prefetch";
import { calendarEventOptions } from "@/queries/calendar/options";
import { contactOptions, companyOptions } from "@/queries/contacts/options";
import { interactionRecordOptions } from "@/queries/context/interactions";
import { dealOptions } from "@/queries/crm/options";
import { messagesQueryOptions } from "@/queries/messaging/options";
import { recordSheetPrefetch } from "@/queries/records/intent-prefetch";
import { projectQueryOptions, taskQueryOptions } from "@/queries/tasks/options";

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
      case "record":
        return recordSheetPrefetch(client, organizationId, id);
      case "calendar_event":
        return prefetch(calendarEventOptions(organizationId, id));
      case "contact_interaction":
        return prefetch(interactionRecordOptions(organizationId, id));
    }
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
