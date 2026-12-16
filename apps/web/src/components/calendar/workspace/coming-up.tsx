import { CalendarColorDot } from "../calendar-color";
import type { CalendarGridProps } from "./calendar-week";
import { IntentLink } from "@/components/layout/intent-link";
import { PageSidebarGroupTitle } from "@/components/layout/page-layout";
import { Item, ItemContent, ItemTitle } from "@/components/ui/item";
import { addDays, eventSpan, eventTitle, eventWhenLabel } from "@/lib/calendar/events/days";
import { MapPin, Users, Video } from "lucide-react";

export function ComingUp({ days, events, now, eventLink, selectedEventId }: CalendarGridProps) {
  const until = addDays(days.at(-1)!, 1);
  const next = events
    .filter((event) => {
      if (event.status === "cancelled" || event.selfResponseStatus === "declined" || event.allDay)
        return false;
      const { start, end } = eventSpan(event);
      return end.getTime() > now && start < until;
    })
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))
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
            <ItemContent className="min-w-0">
              <div className="flex min-w-0">
                <ItemTitle>
                  <CalendarColorDot color={event.color} />
                  <span className="truncate">{eventTitle(event.title)}</span>
                </ItemTitle>
              </div>
              <span className="text-xs text-muted-foreground tabular-nums">
                {eventWhenLabel(event, now)}
              </span>
              <span className="flex items-center gap-1 text-xs text-muted-foreground">
                {event.conferenceUrl && (
                  <>
                    <Video aria-hidden className="size-3.5" />
                    Video call
                  </>
                )}
                {!event.conferenceUrl && event.location && (
                  <>
                    <MapPin aria-hidden className="size-3.5 shrink-0" />
                    <span className="truncate">{event.location}</span>
                  </>
                )}
                {event.attendeeCount > 1 && (
                  <span className="ml-auto inline-flex items-center gap-1">
                    <Users aria-hidden className="size-3.5" />
                    {event.attendeeCount}
                    <span className="sr-only"> people</span>
                  </span>
                )}
              </span>
            </ItemContent>
          </IntentLink>
        </Item>
      ))}
    </section>
  );
}
