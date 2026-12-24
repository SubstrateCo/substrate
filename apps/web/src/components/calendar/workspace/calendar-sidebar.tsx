import type { ReactNode } from "react";

import { CalendarColorDot } from "../calendar-color";
import { CalendarEventMeta } from "./calendar-event-chip";
import type { CalendarGridProps } from "./calendar-week";
import {
  PageContent,
  PageSidebar,
  PageSidebarContent,
  PageSidebarGroupTitle,
  PageSidebarHeader,
} from "@/components/layout/page-layout";
import { IntentLink } from "@/components/links/intent-link";
import { Item, ItemContent, ItemTitle } from "@/components/ui/item";
import { addDays, eventSpan, eventTitle, eventWhenLabel } from "@/lib/calendar/events/days";

export function CalendarFrame({
  upcoming,
  picker,
  children,
  aside,
}: {
  upcoming?: CalendarGridProps | false;
  picker?: ReactNode;
  children: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <>
      {picker && (
        <PageSidebar aria-label="Calendar">
          <PageSidebarHeader title="Calendar" />
          <PageSidebarContent>
            {picker}
            {upcoming && <ComingUp {...upcoming} />}
          </PageSidebarContent>
        </PageSidebar>
      )}
      <PageContent data-calendar-canvas="">{children}</PageContent>
      {aside}
    </>
  );
}

function ComingUp({ days, events, now, eventLink, selectedEventId }: CalendarGridProps) {
  const until = addDays(days.at(-1)!, 1);
  const next = events
    .filter((event) => {
      if (event.status === "cancelled" || event.selfResponseStatus === "declined" || event.allDay)
        return false;
      const { start, end } = eventSpan(event);
      return end.getTime() > now && start < until;
    })
    .toSorted((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))
    .slice(0, 3);
  if (!next.length) return null;
  return (
    <section className="space-y-2" aria-label="Coming up">
      <PageSidebarGroupTitle>Coming up</PageSidebarGroupTitle>
      {next.map((event) => (
        <Item key={event.entityId} asChild size="xs" variant="outline">
          <IntentLink
            {...eventLink(event)}
            className={event.entityId === selectedEventId ? "bg-row-selected" : "bg-card"}
          >
            <ItemContent>
              <div className="flex min-w-0">
                <ItemTitle>
                  <CalendarColorDot color={event.color} />
                  <span className="truncate">{eventTitle(event.title)}</span>
                </ItemTitle>
              </div>
              <span className="text-xs text-muted-foreground tabular-nums">
                {eventWhenLabel(event, now)}
              </span>
              <CalendarEventMeta event={event} compact />
            </ItemContent>
          </IntentLink>
        </Item>
      ))}
    </section>
  );
}
