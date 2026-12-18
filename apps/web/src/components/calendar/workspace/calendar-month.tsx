import { CalendarAgenda } from "./calendar-agenda";
import { CalendarEventChip } from "./calendar-event-chip";
import type { CalendarGridProps } from "./calendar-week";
import { Button } from "@/components/ui/button";
import { agendaTimeLabel, eventsByDay, eventTitle } from "@/lib/calendar/events/days";
import { formatDateOnly, formatDayLabel, formatWeekdayShort, isSameDay } from "@/lib/format/date";
import { cn } from "cn";

const weekdays = Array.from({ length: 7 }, (_, index) => (
  <span key={index} className="py-2 text-center text-xs text-muted-foreground">
    {formatWeekdayShort(new Date(2026, 10, 22 + index))}
  </span>
));

type MonthProps = CalendarGridProps & { anchor: Date; pick: (day: Date) => void };

export function CalendarMonth({ mobile, anchor, pick, ...grid }: MonthProps & { mobile: boolean }) {
  if (mobile) return <CalendarMonthMobile {...grid} anchor={anchor} pick={pick} />;
  const { days, events, ...row } = grid;
  const { now } = row;
  const offset = days[0]!.getDay();
  const cells = Math.ceil((offset + days.length) / 7) * 7;
  const buckets = eventsByDay(events, days);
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
                className={cn(
                  "flex min-h-0 min-w-0 flex-col border-r border-b p-1",
                  isSameDay(day, anchor) && "bg-primary/5",
                )}
              >
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={`Select ${label}`}
                  onClick={() => pick(day)}
                >
                  <time
                    dateTime={formatDateOnly(day)}
                    aria-current={isSameDay(day, now) ? "date" : undefined}
                    className={cn(
                      "flex size-6 shrink-0 items-center justify-center rounded-full text-sm tabular-nums",
                      isSameDay(day, now) && "bg-primary text-primary-foreground",
                    )}
                  >
                    {day.getDate()}
                  </time>
                </Button>
                <ul aria-label={label} className="min-h-0 flex-1 space-y-0.5 overflow-y-auto">
                  {buckets[index - offset]!.map((event) => {
                    const time = agendaTimeLabel(event, day);
                    return (
                      <li key={event.entityId}>
                        <CalendarEventChip
                          event={event}
                          now={now}
                          selected={event.entityId === row.selectedEventId}
                          link={row.eventLink(event)}
                          timeLabel={time}
                          insetRing
                          className="flex items-center gap-1"
                        >
                          <span className="min-w-0 flex-1 truncate font-medium">
                            {eventTitle(event.title)}
                          </span>
                          <span className="hidden shrink-0 text-muted-foreground tabular-nums @min-[72rem]:block">
                            {time}
                          </span>
                        </CalendarEventChip>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function CalendarMonthMobile({ anchor: selectedDay, pick, ...grid }: MonthProps) {
  const { days, events, now } = grid;
  const buckets = eventsByDay(events, days);
  const offset = days[0]!.getDay();
  return (
    <div role="region" aria-label="Month" className="min-h-0 flex-1 overflow-y-auto">
      <div className="grid grid-cols-7 border-b">
        {weekdays}
        {Array.from({ length: offset }, (_, index) => (
          <span key={`empty-${index}`} />
        ))}
        {days.map((day, i) => {
          const count = buckets[i]!.length;
          const label = formatDayLabel(day, now);
          const selected = isSameDay(day, selectedDay);
          return (
            <div key={formatDateOnly(day)} className="grid min-w-0 grid-cols-1">
              <Button
                variant={selected ? "default" : "ghost"}
                size="selection"
                aria-label={`${label}${count ? `, ${count} ${count === 1 ? "event" : "events"}` : ""}`}
                aria-pressed={selected}
                onClick={() => pick(day)}
              >
                {/* oxlint-disable-next-line shadcn/no-arbitrary-values -- Native content must inherit the Button size gap. */}
                <span className="flex min-w-0 flex-col items-center gap-[inherit]">
                  <time
                    dateTime={formatDateOnly(day)}
                    aria-current={isSameDay(day, now) ? "date" : undefined}
                  >
                    {day.getDate()}
                  </time>
                  <span className="h-2 text-xs leading-none" aria-hidden="true">
                    {count > 0 ? "•" : ""}
                  </span>
                </span>
              </Button>
            </div>
          );
        })}
      </div>
      <CalendarAgenda
        {...grid}
        events={buckets[selectedDay.getDate() - 1]!}
        days={[selectedDay]}
        keep={selectedDay}
      />
    </div>
  );
}
