import { useState } from "react";

import { CalendarAgenda, EventRow } from "./calendar-agenda";
import type { CalendarGridProps } from "./calendar-week";
import { Button } from "@/components/ui/button";
import { compareEvents, eventOnDay } from "@/lib/calendar/events/days";
import { formatDateOnly, formatDayLabel, formatWeekdayShort, isSameDay } from "@/lib/format/date";
import { cn } from "cn";

const weekdays = Array.from({ length: 7 }, (_, index) => (
  <span key={index} className="py-2 text-center text-xs text-muted-foreground">
    {formatWeekdayShort(new Date(2026, 10, 22 + index))}
  </span>
));

export function CalendarMonth({ mobile, ...grid }: CalendarGridProps & { mobile: boolean }) {
  if (mobile) return <CalendarMonthMobile key={formatDateOnly(grid.days[0]!)} {...grid} />;
  const { days, events, ...row } = grid;
  const { now } = row;
  const offset = days[0]!.getDay();
  const cells = Math.ceil((offset + days.length) / 7) * 7;
  const sorted = [...events].sort(compareEvents);
  return (
    <div
      role="region"
      aria-label="Month"
      className="min-h-0 flex-1 overflow-x-auto overflow-y-hidden"
    >
      <div className="flex h-full min-w-xl flex-col">
        <div className="grid shrink-0 grid-cols-7 border-b">{weekdays}</div>
        <div
          className="grid min-h-0 flex-1 auto-rows-fr grid-cols-7 grid-rows-(--month-rows)"
          style={{ "--month-rows": `repeat(${cells / 7}, minmax(0, 1fr))` }}
        >
          {Array.from({ length: cells }, (_, index) => {
            const day = index < offset ? undefined : days.at(index - offset);
            if (!day)
              return <div key={index} aria-hidden="true" className="border-r border-b bg-inset" />;
            const label = formatDayLabel(day, now);
            return (
              <section
                key={index}
                aria-label={label}
                className="flex min-h-0 min-w-0 flex-col border-r border-b p-1"
              >
                <time
                  dateTime={formatDateOnly(day)}
                  aria-current={isSameDay(day, now) ? "date" : undefined}
                  className={cn(
                    "mb-1 flex size-6 shrink-0 items-center justify-center rounded-full text-xs tabular-nums",
                    isSameDay(day, now) && "bg-primary text-primary-foreground",
                  )}
                >
                  {day.getDate()}
                </time>
                <ul aria-label={label} className="min-h-0 flex-1 space-y-0.5 overflow-y-auto">
                  {sorted
                    .filter((event) => eventOnDay(event, day))
                    .map((event) => (
                      <EventRow key={event.entityId} compact event={event} day={day} {...row} />
                    ))}
                </ul>
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function CalendarMonthMobile(grid: CalendarGridProps) {
  const { days, events, now, selectedEventId } = grid;
  const [selectedDay, setSelectedDay] = useState(() => {
    const selectedEvent = events.find((event) => event.entityId === selectedEventId);
    return (
      days.find((day) => selectedEvent && eventOnDay(selectedEvent, day)) ??
      days.find((day) => isSameDay(day, now)) ??
      days.find((day) => events.some((event) => eventOnDay(event, day))) ??
      days[0]!
    );
  });
  const offset = days[0]!.getDay();
  return (
    <div role="region" aria-label="Month" className="min-h-0 flex-1 overflow-y-auto">
      <div className="grid grid-cols-7 border-b">
        {weekdays}
        {Array.from({ length: offset }, (_, index) => (
          <span key={`empty-${index}`} />
        ))}
        {days.map((day) => {
          const count = events.filter((event) => eventOnDay(event, day)).length;
          const label = formatDayLabel(day, now);
          const selected = isSameDay(day, selectedDay);
          return (
            <Button
              key={formatDateOnly(day)}
              variant={selected ? "default" : "ghost"}
              size="selection"
              className="w-full min-w-0 flex-col"
              aria-label={`${label}${count ? `, ${count} ${count === 1 ? "event" : "events"}` : ""}`}
              aria-pressed={selected}
              onClick={() => setSelectedDay(day)}
            >
              <time
                dateTime={formatDateOnly(day)}
                aria-current={isSameDay(day, now) ? "date" : undefined}
              >
                {day.getDate()}
              </time>
              <span className="h-2 text-xs leading-none" aria-hidden="true">
                {count > 0 ? "•" : ""}
              </span>
            </Button>
          );
        })}
      </div>
      <CalendarAgenda {...grid} days={[selectedDay]} keep={selectedDay} />
    </div>
  );
}
