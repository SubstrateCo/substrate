import type { CalendarEventSummary } from "@substrate/contracts/calendar";

import type { LinkProps } from "@tanstack/react-router";

import { useState } from "react";

import { CalendarAgenda } from "./calendar-agenda";
import { Button } from "@/components/ui/button";
import { eventOnDay, groupEventsByDay } from "@/lib/calendar/days";
import { formatDateOnly, formatDayLabel, formatWeekdayShort, isSameDay } from "@/lib/format/date";

export function CalendarMonthMobile({
  days,
  events,
  now,
  selectedEventId,
  eventLink,
}: {
  days: readonly Date[];
  events: readonly CalendarEventSummary[];
  now: number;
  selectedEventId?: string;
  eventLink: (event: CalendarEventSummary) => LinkProps;
}) {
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
        {Array.from({ length: 7 }, (_, index) => (
          <span key={index} className="py-2 text-center text-xs text-muted-foreground">
            {formatWeekdayShort(new Date(2026, 10, 22 + index))}
          </span>
        ))}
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
      <CalendarAgenda
        days={groupEventsByDay(events, [selectedDay], selectedDay)}
        now={now}
        selectedEventId={selectedEventId}
        eventLink={eventLink}
      />
    </div>
  );
}
