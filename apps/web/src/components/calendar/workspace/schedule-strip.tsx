import { useRef } from "react";

import type { CalendarGridProps } from "./calendar-week";
import { ButtonContent } from "@/components/feedback/actions/button-content";
import { Button } from "@/components/ui/button";
import { eventsByDay } from "@/lib/calendar/events/days";
import { formatDayLabel, formatWeekdayShort, isSameDay } from "@/lib/format/date";
import { cn } from "cn";

export function ScheduleStrip({
  days,
  events,
  now,
  anchor,
  pick,
  shift,
}: Pick<CalendarGridProps, "days" | "events" | "now"> & {
  anchor: Date;
  pick: (day: Date) => void;
  shift: (direction: 1 | -1) => void;
}) {
  const start = useRef<{ x: number; y: number } | null>(null);
  const buckets = eventsByDay(events, days);
  return (
    <div
      role="group"
      aria-label="Week days"
      className="grid shrink-0 touch-pan-y grid-cols-7 border-b px-2 pb-2"
      onTouchStart={(event) => {
        const touch = event.touches.length === 1 && event.touches[0];
        start.current = touch ? { x: touch.clientX, y: touch.clientY } : null;
      }}
      onTouchCancel={() => {
        start.current = null;
      }}
      onTouchEnd={(event) => {
        const origin = start.current;
        start.current = null;
        const end = event.changedTouches[0];
        if (!origin || !end) return;
        const dx = end.clientX - origin.x;
        if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(end.clientY - origin.y))
          shift(dx < 0 ? 1 : -1);
      }}
    >
      {days.map((day, index) => {
        const selected = isSameDay(day, anchor);
        const count = buckets[index]!.length;
        return (
          <div key={day.getTime()} className="grid min-w-0 grid-cols-1">
            <Button
              variant={selected ? "accent" : "ghost"}
              size="selection"
              aria-label={`${formatDayLabel(day, now)}, ${count} ${count === 1 ? "event" : "events"}`}
              aria-pressed={selected}
              onClick={() => pick(day)}
            >
              <ButtonContent orientation="column">
                <span className="text-xs text-muted-foreground">{formatWeekdayShort(day)}</span>
                <span className={cn(isSameDay(day, now) && "text-primary")}>{day.getDate()}</span>
                <span
                  aria-hidden
                  className={cn("size-1 rounded-full", count > 0 && "bg-primary")}
                />
              </ButtonContent>
            </Button>
          </div>
        );
      })}
    </div>
  );
}
