import type { CalendarEventSummary } from "@substrate/contracts/calendar";

import { Link, type LinkProps } from "@tanstack/react-router";

import { useEffectEvent, useLayoutEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { useNow } from "@/hooks/timing/use-now";
import { useMediaQuery } from "@/hooks/use-media-query";
import { eventsByDay, eventEnded, eventOnDay, eventTitle } from "@/lib/calendar/events/days";
import {
  dayMinutes,
  initialScrollMinutes,
  layoutDay,
  nowMinutes,
} from "@/lib/calendar/events/week-layout";
import {
  formatDayLabel,
  formatHour,
  formatTime,
  formatTimeRange,
  formatWeekdayShort,
  isSameDay,
} from "@/lib/format/date";
import { cn } from "cn";

const hours = Array.from({ length: 24 }, (_, hour) => hour);
const percent = (minutes: number) => `${(minutes / dayMinutes) * 100}%`;
const hourLabelOffset = 8;
const compactBlockMinutes = 30;
const oneLineBlockMinutes = 45;

/** Props shared by the week and month grids. */
export type CalendarGridProps = {
  days: readonly Date[];
  events: readonly CalendarEventSummary[];
  now: number;
  selectedEventId?: string;
  eventLink: (event: CalendarEventSummary) => LinkProps;
};

export function CalendarWeek({ days, events, now, selectedEventId, eventLink }: CalendarGridProps) {
  const mobile = useMediaQuery("(max-width: 767px)");
  const [weekday, setWeekday] = useState(() => {
    const selected = events.find((event) => event.entityId === selectedEventId);
    const index = days.findIndex((day) =>
      selected ? eventOnDay(selected, day) : isSameDay(day, now),
    );
    return index < 0 ? 3 : index;
  });
  const scroller = useRef<HTMLDivElement>(null);
  const shown = days.filter((_, index) => !mobile || index === weekday);
  const buckets = eventsByDay(events, shown);
  const columns = shown.map((day, i) => ({
    day,
    allDay: buckets[i]!.filter((event) => event.allDay),
    placed: layoutDay(buckets[i]!, day),
  }));
  const scrollMinutes = initialScrollMinutes(columns.flatMap(({ placed }) => placed));
  const hasAllDay = columns.some(({ allDay }) => allDay.length > 0);
  const weekKey = days[0]?.getTime();
  const scrollToStart = useEffectEvent(() => {
    const element = scroller.current;
    if (element)
      element.scrollTop = Math.max(
        0,
        (element.scrollHeight * scrollMinutes) / dayMinutes - hourLabelOffset,
      );
  });
  const mobileDay = mobile ? weekday : undefined;
  // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Scroll when the displayed week or phone day changes, not on every refresh of its events.
  useLayoutEffect(() => scrollToStart(), [weekKey, mobileDay]);
  function eventBlock(event: CalendarEventSummary, height?: number) {
    const title = eventTitle(event.title);
    const time = height === undefined ? undefined : formatTimeRange(event.startsAt, event.endsAt);
    const selected = event.entityId === selectedEventId;
    const oneLine = height !== undefined && height < oneLineBlockMinutes;
    return (
      <Link
        {...eventLink(event)}
        aria-current={selected ? "true" : undefined}
        aria-label={time ? `${title}, ${time}` : undefined}
        title={time ? `${title} · ${time}` : title}
        style={{ "--calendar-color": event.color ?? "var(--primary)" }}
        className={cn(
          "block size-full overflow-hidden rounded-md border-l-3 border-(--calendar-color) bg-(--calendar-color)/15 px-1.5 py-0.5 text-left text-xs text-foreground transition-colors outline-none hover:bg-(--calendar-color)/25 focus-visible:ring-2 focus-visible:ring-ring",
          height === undefined && "truncate font-medium",
          oneLine && "flex gap-1",
          height !== undefined && height < compactBlockMinutes && "items-center py-0 leading-none",
          eventEnded(event, now) &&
            "bg-(--calendar-color)/8 text-muted-foreground hover:bg-(--calendar-color)/15",
          selected && "ring-2 ring-ring",
          event.status === "cancelled" && "line-through opacity-60",
        )}
      >
        {time ? (
          <>
            <span className={cn("block truncate font-medium", oneLine && "max-w-full shrink-0")}>
              {title}
            </span>
            <span className="block min-w-0 truncate text-muted-foreground">
              {oneLine ? formatTime(event.startsAt) : time}
            </span>
          </>
        ) : (
          title
        )}
      </Link>
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-x-auto">
      {mobile && (
        <div role="group" aria-label="Week days" className="grid shrink-0 grid-cols-7 border-b">
          {days.map((day, index) => (
            <Button
              key={day.getTime()}
              variant={weekday === index ? "accent" : "ghost"}
              size="selection"
              className="w-full min-w-0 flex-col"
              aria-label={formatDayLabel(day, now)}
              aria-pressed={weekday === index}
              onClick={() => setWeekday(index)}
            >
              <span className="text-xs text-muted-foreground">{formatWeekdayShort(day)}</span>
              <span className={cn(isSameDay(day, now) && "text-primary")}>{day.getDate()}</span>
            </Button>
          ))}
        </div>
      )}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col md:min-w-xl">
        <div className="hidden shrink-0 scrollbar-gutter-stable overflow-y-hidden border-b md:flex">
          <div className="w-14 shrink-0" />
          <div data-testid="week-day-headings" className="grid flex-1 grid-cols-7">
            {days.map((day) => {
              const today = isSameDay(day, now);
              return (
                <div
                  key={day.getTime()}
                  title={formatDayLabel(day, now)}
                  className="flex items-center justify-center gap-1.5 border-l py-2 text-xs text-muted-foreground"
                >
                  <span>{formatWeekdayShort(day)}</span>
                  <span
                    aria-current={today ? "date" : undefined}
                    className={cn(
                      "flex size-6 items-center justify-center rounded-full text-sm font-medium text-foreground tabular-nums",
                      today && "bg-primary text-primary-foreground",
                    )}
                  >
                    {day.getDate()}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
        {hasAllDay && (
          <div className="flex shrink-0 scrollbar-gutter-stable overflow-y-hidden border-b">
            <div className="flex w-14 shrink-0 items-start justify-end px-2 py-1.5 text-xs text-muted-foreground">
              All day
            </div>
            <div
              data-testid="week-all-day-columns"
              className="grid min-w-0 flex-1 grid-cols-1 md:grid-cols-7"
            >
              {columns.map(({ day, allDay }) => (
                <ul key={day.getTime()} className="min-w-0 space-y-0.5 border-l p-0.5">
                  {allDay.map((event) => (
                    <li key={event.entityId}>{eventBlock(event)}</li>
                  ))}
                </ul>
              ))}
            </div>
          </div>
        )}
        <div
          ref={scroller}
          data-testid="week-time-scroller"
          className="min-h-0 flex-1 scrollbar-gutter-stable overflow-y-auto"
        >
          <div className="relative flex h-288">
            <div aria-hidden="true" className="w-14 shrink-0">
              {hours.map((hour) => (
                <div key={hour} className="relative h-12">
                  {hour > 0 && (
                    <span className="absolute -top-2 right-2 text-xs text-muted-foreground tabular-nums">
                      {formatHour(new Date(2000, 0, 1, hour))}
                    </span>
                  )}
                </div>
              ))}
            </div>
            <div
              data-testid="week-time-columns"
              className="grid min-w-0 flex-1 grid-cols-1 md:grid-cols-7"
            >
              {columns.map(({ day, placed }) => (
                <ul
                  key={day.getTime()}
                  aria-label={formatDayLabel(day, now)}
                  className="relative min-w-0 border-l"
                >
                  {hours.map((hour) => (
                    <li key={hour} aria-hidden="true" className="h-12 border-b border-border/60" />
                  ))}
                  {placed.map((item) => (
                    <li
                      key={item.event.entityId}
                      style={{
                        "--event-top": percent(item.top),
                        "--event-height": percent(item.height),
                        "--event-left": `${(item.column / item.columns) * 100}%`,
                        "--event-width": `${100 / item.columns}%`,
                      }}
                      className="absolute top-(--event-top) left-(--event-left) h-(--event-height) w-(--event-width) p-px pr-1"
                    >
                      {eventBlock(item.event, item.height)}
                    </li>
                  ))}
                  {isSameDay(day, now) && <NowLine />}
                </ul>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** The current time in today's column. It owns the minute clock, so the week does not re-render. */
function NowLine() {
  const now = useNow(true, 60_000);
  return (
    <li
      aria-hidden="true"
      style={{ "--now-top": percent(nowMinutes(new Date(now))) }}
      className="pointer-events-none absolute inset-x-0 top-(--now-top) z-10 h-0.5 bg-primary"
    >
      <span className="absolute -top-1 -left-1 size-2.5 rounded-full bg-primary" />
    </li>
  );
}
