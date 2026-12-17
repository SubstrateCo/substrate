import type { CalendarEventSummary } from "@substrate/contracts/calendar";

import type { CalendarGridProps } from "./calendar-week";
import { Tag } from "@/components/feedback/badges/tag";
import { ContentNotice } from "@/components/feedback/content-notice";
import { IntentLink } from "@/components/layout/navigation/intent-link";
import { rowTitleVariants } from "@/components/layout/row-state";
import { SettingsList } from "@/components/layout/settings";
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
import { CalendarDays, MapPin, Users, Video } from "lucide-react";

export function CalendarAgenda({
  days,
  events,
  keep,
  ...row
}: CalendarGridProps & { keep?: Date }) {
  const { now } = row;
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
          const events = [...group.allDay, ...group.timed];
          const today = isSameDay(group.day, now);
          return (
            <li key={group.key} aria-labelledby={`agenda-${group.key}`} className="space-y-2">
              <Heading level={2} id={`agenda-${group.key}`}>
                <span className="flex items-baseline gap-2">
                  <span className={cn(today && "text-primary")}>{label}</span>
                  {(label === "Today" || label === "Yesterday") && (
                    <span className="text-xs font-normal text-muted-foreground">
                      {formatShortDate(group.day, now)}
                    </span>
                  )}
                </span>
              </Heading>
              {events.length === 0 ? (
                <ContentNotice variant="inline" title="No events" />
              ) : (
                <SettingsList>
                  {events.map((event) => (
                    <EventRow
                      key={event.entityId}
                      event={event}
                      day={group.day}
                      showCalendar={showCalendar}
                      {...row}
                    />
                  ))}
                </SettingsList>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export function EventRow({
  event,
  day,
  compact,
  showCalendar,
  now,
  selectedEventId,
  eventLink,
}: Omit<CalendarGridProps, "days" | "events"> & {
  event: CalendarEventSummary;
  day: Date;
  compact?: boolean;
  showCalendar?: boolean;
}) {
  const selected = event.entityId === selectedEventId;
  const cancelled = event.status === "cancelled";
  const ended = eventEnded(event, now);
  const title = eventTitle(event.title);
  const time = agendaTimeLabel(event, day);
  if (compact)
    return (
      <li>
        <IntentLink
          {...eventLink(event)}
          aria-current={selected ? "true" : undefined}
          aria-label={`${title}, ${time}`}
          title={`${title} · ${time}`}
          style={{ "--calendar-color": event.color ?? "var(--primary)" }}
          className={cn(
            "flex items-center gap-1 rounded-md border-l-3 border-(--calendar-color) bg-(--calendar-color)/25 px-1.5 py-1 text-xs hover:bg-(--calendar-color)/35 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            ended && !selected && "bg-(--calendar-color)/15",
            selected && "ring-2 ring-inset ring-ring",
            cancelled && "line-through opacity-60",
          )}
        >
          <span className="min-w-0 flex-1 truncate font-medium">{title}</span>
          <span className="hidden shrink-0 text-muted-foreground tabular-nums @min-[72rem]:block">
            {time}
          </span>
        </IntentLink>
      </li>
    );
  let state: "read" | "closed" | "canceled" = "read";
  if (cancelled) state = "canceled";
  else if (ended) state = "closed";
  return (
    <li>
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
              <span className="text-xs text-muted-foreground tabular-nums">{time}</span>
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
                    {title}
                  </span>
                  {cancelled && <Tag>Cancelled</Tag>}
                </span>
              </ItemTitle>
            </div>
            <span className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
              {showCalendar && <span className="truncate">{event.calendarName}</span>}
              {event.location && (
                <span className="inline-flex max-w-full min-w-0 items-center gap-1">
                  <MapPin aria-hidden className="size-3 shrink-0" />
                  <span className="truncate">{event.location}</span>
                </span>
              )}
              {event.conferenceUrl && (
                <span className="inline-flex items-center gap-1">
                  <Video aria-hidden className="size-3 shrink-0" />
                  Video call
                </span>
              )}
              {event.attendeeCount > 1 && (
                <span className="inline-flex items-center gap-1">
                  <Users aria-hidden className="size-3 shrink-0" />
                  {`${event.attendeeCount} people`}
                </span>
              )}
            </span>
          </ItemContent>
        </IntentLink>
      </Item>
    </li>
  );
}
