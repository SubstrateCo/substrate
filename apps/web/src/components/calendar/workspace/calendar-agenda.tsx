import { CalendarEventMeta } from "./calendar-event-chip";
import type { CalendarGridProps } from "./calendar-week";
import { Tag } from "@/components/feedback/badges/tag";
import { ContentNotice } from "@/components/feedback/content-notice";
import { rowTitleVariants } from "@/components/layout/row-state";
import { SettingsList } from "@/components/layout/settings";
import { IntentLink } from "@/components/links/intent-link";
import { Heading } from "@/components/ui/heading";
import { Item, ItemContent, ItemMedia, ItemTitle } from "@/components/ui/item";
import {
  agendaTimeLabel,
  eventEnded,
  eventTitle,
  groupEventsByDay,
} from "@/lib/calendar/events/days";
import { formatDayLabel, formatShortDate, isSameDay } from "@/lib/format/date";
import { cn } from "cn";
import { CalendarDays } from "lucide-react";

export function CalendarAgenda({
  days,
  events,
  keep,
  now,
  selectedEventId,
  eventLink,
}: CalendarGridProps & { keep?: Date }) {
  const groups = groupEventsByDay(events, days, keep);
  const showCalendar = new Set(events.map((event) => event.calendarEntityId)).size > 1;
  if (!groups.length)
    return (
      <ContentNotice
        icon={CalendarDays}
        title="Nothing scheduled"
        description="Hidden calendars are not shown."
      />
    );
  return (
    <div className="@container p-4 sm:p-6">
      <ol aria-label="Agenda" className="mx-auto w-full max-w-4xl space-y-6">
        {groups.map((group) => {
          const label = formatDayLabel(group.day, now);
          const dayEvents = [...group.allDay, ...group.timed];
          return (
            <li key={group.key} aria-labelledby={`agenda-${group.key}`} className="space-y-2">
              <Heading level={2} id={`agenda-${group.key}`}>
                <span className="flex items-baseline gap-2">
                  <span className={cn(isSameDay(group.day, now) && "text-primary")}>{label}</span>
                  {(label === "Today" || label === "Yesterday") && (
                    <span className="text-xs font-normal text-muted-foreground">
                      {formatShortDate(group.day, now)}
                    </span>
                  )}
                </span>
              </Heading>
              {dayEvents.length === 0 ? (
                <ContentNotice variant="inline" title="No events" />
              ) : (
                <SettingsList>
                  {dayEvents.map((event) => {
                    const selected = event.entityId === selectedEventId;
                    const cancelled = event.status === "cancelled";
                    let state: "read" | "closed" | "canceled" = "read";
                    if (cancelled) state = "canceled";
                    else if (eventEnded(event, now)) state = "closed";
                    return (
                      <li key={event.entityId}>
                        <Item asChild>
                          <IntentLink
                            {...eventLink(event)}
                            aria-current={selected ? "true" : undefined}
                            className={cn(
                              "items-start focus-visible:bg-row-hover",
                              selected &&
                                "[a]:bg-row-selected [a]:text-row-selected-foreground [a]:hover:bg-row-selected [a]:focus-visible:bg-row-selected",
                            )}
                          >
                            <div className="flex w-20 shrink-0 justify-start @min-[32rem]:w-36">
                              <ItemMedia>
                                <span className="text-xs text-muted-foreground tabular-nums">
                                  {agendaTimeLabel(event, group.day)}
                                </span>
                              </ItemMedia>
                            </div>
                            <span
                              aria-hidden
                              style={{ "--calendar-color": event.color ?? "var(--primary)" }}
                              className="w-1 self-stretch rounded-full bg-(--calendar-color)"
                            />
                            <ItemContent>
                              <div className="flex min-w-0">
                                <ItemTitle>
                                  <span className="flex min-w-0 flex-wrap items-center gap-2">
                                    <span
                                      className={cn(
                                        "truncate text-sm font-medium",
                                        rowTitleVariants({ state, selected }),
                                      )}
                                    >
                                      {eventTitle(event.title)}
                                    </span>
                                    {cancelled && <Tag>Cancelled</Tag>}
                                  </span>
                                </ItemTitle>
                              </div>
                              <CalendarEventMeta event={event} showCalendar={showCalendar} />
                            </ItemContent>
                          </IntentLink>
                        </Item>
                      </li>
                    );
                  })}
                </SettingsList>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
