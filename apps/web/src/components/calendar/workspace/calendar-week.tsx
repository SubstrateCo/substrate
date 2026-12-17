import type { CalendarEventSummary } from "@substrate/contracts/calendar";

import type { LinkProps } from "@tanstack/react-router";

import { useEffectEvent, useLayoutEffect, useRef } from "react";

import { IntentLink } from "@/components/layout/intent-link";
import { useNow } from "@/hooks/timing/use-now";
import { useMediaQuery } from "@/hooks/use-media-query";
import { eventsByDay, eventEnded, eventTitle } from "@/lib/calendar/events/days";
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
import type { NavigationIntent } from "@/queries/navigation/intent-prefetch";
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
  eventLink: (event: CalendarEventSummary) => LinkProps & { intent?: NavigationIntent };
};

export function CalendarWeek({
  days,
  events,
  now,
  selectedEventId,
  eventLink,
  anchor,
}: CalendarGridProps & { anchor?: Date }) {
  const mobile = useMediaQuery("(max-width: 767px)");
  const single = days.length === 1;
  const track = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const buckets = eventsByDay(events, days);
  const columns = days.map((day, i) => ({
    day,
    allDay: buckets[i]!.filter((event) => event.allDay),
    placed: layoutDay(buckets[i]!, day),
  }));
  const first = initialScrollMinutes(columns.flatMap(({ placed }) => placed));
  const scrollMinutes = days.some((day) => isSameDay(day, now))
    ? Math.max(first, nowMinutes(new Date(now)) - 150)
    : first;
  const hasAllDay = columns.some(({ allDay }) => allDay.length > 0);
  const weekKey = mobile ? anchor?.getTime() : days[0]?.getTime();
  const scrollToStart = useEffectEvent(
    (start: number | undefined, phone: boolean, oneDay: boolean) => {
      const viewport = track.current;
      if (viewport && phone && !oneDay) {
        const index = columns.findIndex(({ day }) => isSameDay(day, start ?? now));
        viewport.scrollLeft =
          (Math.max(0, index) * (viewport.scrollWidth - viewport.clientWidth)) / 5;
      }
      const element = scroller.current;
      if (element)
        (phone && viewport ? viewport : element).scrollTop = Math.max(
          0,
          (element.scrollHeight * scrollMinutes) / dayMinutes - hourLabelOffset,
        );
    },
  );
  useLayoutEffect(() => scrollToStart(weekKey, mobile, single), [weekKey, mobile, single]);
  function eventBlock(event: CalendarEventSummary, height?: number, crowded = false) {
    const title = eventTitle(event.title);
    const time = height === undefined ? undefined : formatTimeRange(event.startsAt, event.endsAt);
    const selected = event.entityId === selectedEventId;
    const oneLine = height !== undefined && height < oneLineBlockMinutes;
    return (
      <IntentLink
        {...eventLink(event)}
        aria-current={selected ? "true" : undefined}
        aria-label={time ? `${title}, ${time}` : undefined}
        title={time ? `${title} · ${time}` : title}
        style={{ "--calendar-color": event.color ?? "var(--primary)" }}
        className={cn(
          "block size-full overflow-hidden rounded-md border-l-3 border-(--calendar-color) bg-(--calendar-color)/25 px-1.5 py-1 text-left text-xs text-foreground transition-colors outline-none hover:bg-(--calendar-color)/35 focus-visible:ring-2 focus-visible:ring-ring",
          height === undefined && "truncate font-medium",
          oneLine && "flex gap-1",
          height !== undefined && height < compactBlockMinutes && "items-center py-0 leading-none",
          eventEnded(event, now) && "bg-(--calendar-color)/15 hover:bg-(--calendar-color)/25",
          selected && "ring-2 ring-ring",
          event.status === "cancelled" && "line-through opacity-60",
        )}
      >
        {time ? (
          <>
            <span
              className={cn(
                "block font-medium",
                crowded ? "line-clamp-2 leading-tight" : "truncate",
                oneLine && "max-w-full shrink-0",
              )}
            >
              {title}
            </span>
            <span
              className={cn(
                "block min-w-0 truncate text-muted-foreground",
                crowded && oneLine && "hidden",
              )}
            >
              {oneLine ? formatTime(event.startsAt) : time}
            </span>
          </>
        ) : (
          title
        )}
      </IntentLink>
    );
  }
  return (
    <div ref={track} className="flex min-h-0 flex-1 flex-col overflow-auto">
      <div
        className={cn(
          "flex flex-col md:min-h-0 md:flex-1",
          // oxlint-disable-next-line shadcn/no-arbitrary-values -- Fit two of seven days beside the w-14 time gutter: gutter + 7 * (available width - gutter) / 2.
          single ? "min-w-0" : "min-w-[calc(350cqw-8.75rem)] md:min-w-xl",
        )}
      >
        <div className="sticky top-0 z-30 shrink-0 bg-background">
          <div
            className={cn(
              "flex shrink-0 border-b md:scrollbar-gutter-stable md:overflow-y-hidden",
              single && "max-md:hidden",
            )}
          >
            <div className="sticky left-0 z-10 w-14 shrink-0 bg-background" />
            <div
              data-testid="week-day-headings"
              className={cn("grid flex-1", single ? "grid-cols-1" : "grid-cols-7")}
            >
              {days.map((day) => {
                const today = isSameDay(day, now);
                return (
                  <div
                    key={day.getTime()}
                    title={formatDayLabel(day, now)}
                    className={cn(
                      "flex items-center justify-center gap-2 border-l py-3 text-sm text-muted-foreground",
                      today && "bg-primary/5 text-primary",
                    )}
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
            <div className="flex shrink-0 border-b md:scrollbar-gutter-stable md:overflow-y-hidden">
              <div className="sticky left-0 z-10 flex w-14 shrink-0 items-start justify-end bg-background px-2 py-1.5 text-xs text-muted-foreground">
                All day
              </div>
              <div
                data-testid="week-all-day-columns"
                className={cn("grid min-w-0 flex-1", single ? "grid-cols-1" : "grid-cols-7")}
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
        </div>
        <div
          ref={scroller}
          data-testid="week-time-scroller"
          className="md:min-h-0 md:flex-1 md:scrollbar-gutter-stable md:overflow-y-auto"
        >
          <div className="relative flex h-480">
            <div aria-hidden="true" className="sticky left-0 z-20 w-14 shrink-0 bg-background">
              {hours.map((hour) => (
                <div key={hour} className="relative h-20">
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
              className={cn("grid min-w-0 flex-1", single ? "grid-cols-1" : "grid-cols-7")}
            >
              {columns.map(({ day, placed }) => (
                <ul
                  key={day.getTime()}
                  aria-label={formatDayLabel(day, now)}
                  className={cn(
                    "relative min-w-0 border-l",
                    !single && isSameDay(day, now) && "bg-primary/5",
                  )}
                >
                  {hours.map((hour) => (
                    <li key={hour} aria-hidden="true" className="h-20 border-b border-border/60" />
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
                      {eventBlock(item.event, item.height, !single && item.columns > 1)}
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
