import type { CalendarEventSummary } from "@substrate/contracts/calendar";

import { Link } from "@tanstack/react-router";

import { CalendarColorDot } from "../calendar-color";
import type { CalendarGridProps } from "./calendar-week";
import { Tag } from "@/components/feedback/badges/tag";
import { ContentNotice } from "@/components/feedback/content-notice";
import { rowTitleVariants } from "@/components/layout/row-state";
import { SettingsList } from "@/components/layout/settings-section";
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
              <Heading level={2} id={`agenda-${group.key}`} className="flex items-baseline gap-2">
                <span className={cn(today && "text-primary")}>{label}</span>
                {(label === "Today" || label === "Yesterday") && (
                  <span className="text-xs font-normal text-muted-foreground">
                    {formatShortDate(group.day, now)}
                  </span>
                )}
              </Heading>
              {events.length === 0 ? (
                <ContentNotice variant="inline" title="No events" />
              ) : (
                <SettingsList>
                  {events.map((event) => (
                    <EventRow key={event.entityId} event={event} day={group.day} {...row} />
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
  now,
  selectedEventId,
  eventLink,
}: Omit<CalendarGridProps, "days" | "events"> & {
  event: CalendarEventSummary;
  day: Date;
  compact?: boolean;
}) {
  const selected = event.entityId === selectedEventId;
  const cancelled = event.status === "cancelled";
  const ended = eventEnded(event, now);
  const title = eventTitle(event.title);
  const time = agendaTimeLabel(event, day);
  let state: "read" | "closed" | "canceled" = "read";
  if (cancelled) state = "canceled";
  else if (ended) state = "closed";
  return (
    <li>
      <Item asChild size={compact ? "xs" : "default"}>
        <Link
          {...eventLink(event)}
          aria-current={selected ? "true" : undefined}
          aria-label={compact ? `${title}, ${time}` : undefined}
          title={compact ? `${title} · ${time}` : undefined}
          className={cn(
            !compact && "items-start focus-visible:bg-row-hover",
            selected &&
              "[a]:bg-row-selected [a]:text-row-selected-foreground [a]:hover:bg-row-selected [a]:focus-visible:bg-row-selected",
          )}
        >
          {!compact && (
            <ItemMedia className="basis-full justify-start @min-[32rem]:w-36 @min-[32rem]:basis-auto">
              <span className="text-xs text-muted-foreground tabular-nums">{time}</span>
            </ItemMedia>
          )}
          <ItemMedia>
            <CalendarColorDot color={event.color} className={compact ? undefined : "mt-1.5"} />
          </ItemMedia>
          <ItemContent className="min-w-0">
            <ItemTitle className={compact ? "w-full" : "max-w-full flex-wrap"}>
              <span
                className={
                  compact
                    ? cn(
                        "min-w-0 truncate text-xs",
                        ended && !selected && "text-muted-foreground",
                        cancelled && "line-through",
                      )
                    : cn("truncate text-sm font-medium", rowTitleVariants({ state, selected }))
                }
              >
                {title}
              </span>
              {!compact && cancelled && <Tag>Cancelled</Tag>}
            </ItemTitle>
            {compact ? (
              <span className="truncate text-xs text-muted-foreground">{time}</span>
            ) : (
              <span className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                <span className="truncate">{event.calendarName}</span>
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
            )}
          </ItemContent>
        </Link>
      </Item>
    </li>
  );
}
