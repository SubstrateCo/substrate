import { CalendarColorDot } from "../calendar-color";
import { CalendarEventMeta } from "./calendar-event-chip";
import type { CalendarGridProps } from "./calendar-week";
import { ContentNotice } from "@/components/feedback/content-notice";
import { PageSidebarGroupTitle } from "@/components/layout/page-layout";
import { IntentLink } from "@/components/links/intent-link";
import { Item, ItemContent, ItemTitle } from "@/components/ui/item";
import { agendaTimeLabel, eventsByDay, eventTitle } from "@/lib/calendar/events/days";
import { formatDayLabel, formatShortDate, isSameDay } from "@/lib/format/date";

export function CalendarDaySchedule({
  anchor,
  events,
  now,
  eventLink,
  selectedEventId,
}: Omit<CalendarGridProps, "days"> & { anchor: Date }) {
  const onDay = eventsByDay(
    events.filter(
      (event) => event.status !== "cancelled" && event.selfResponseStatus !== "declined",
    ),
    [anchor],
  )[0]!;
  const label = isSameDay(anchor, now)
    ? `Today · ${formatShortDate(anchor, now)}`
    : formatDayLabel(anchor, now);
  return (
    <section className="space-y-2" aria-label="Selected day">
      <PageSidebarGroupTitle>{label}</PageSidebarGroupTitle>
      {!onDay.length && <ContentNotice variant="inline" title="No events scheduled." />}
      {onDay.map((event) => (
        <Item key={event.entityId} asChild size="xs">
          <IntentLink
            {...eventLink(event)}
            aria-current={event.entityId === selectedEventId ? "true" : undefined}
            className={
              event.entityId === selectedEventId
                ? "[a]:bg-row-selected [a]:text-row-selected-foreground [a]:hover:bg-row-selected"
                : undefined
            }
          >
            <ItemContent>
              <div className="flex min-w-0">
                <ItemTitle>
                  <CalendarColorDot color={event.color} />
                  <span className="truncate">{eventTitle(event.title)}</span>
                </ItemTitle>
              </div>
              <span className="text-xs text-muted-foreground tabular-nums">
                {agendaTimeLabel(event, anchor)}
              </span>
              <CalendarEventMeta event={event} compact />
            </ItemContent>
          </IntentLink>
        </Item>
      ))}
    </section>
  );
}
