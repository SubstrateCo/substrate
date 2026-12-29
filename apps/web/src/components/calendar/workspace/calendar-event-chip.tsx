import type { CalendarEventSummary } from "@substrate/contracts/calendar";

import type { LinkProps } from "@tanstack/react-router";

import type { ReactNode } from "react";

import { IntentLink } from "@/components/links/intent-link";
import { eventEnded, eventTitle } from "@/lib/calendar/events/days";
import type { NavigationIntent } from "@/queries/navigation/intent-prefetch";
import { cn } from "cn";
import { MapPin, Users, Video } from "lucide-react";

export type CalendarEventLink = LinkProps & { intent?: NavigationIntent };

/** Color-accented calendar event link shared by month cells, week blocks, and all-day chips. */
export function CalendarEventChip({
  event,
  now,
  selected,
  link,
  timeLabel,
  insetRing = false,
  className,
  children,
}: {
  event: CalendarEventSummary;
  now: number;
  selected: boolean;
  link: CalendarEventLink;
  timeLabel?: string;
  insetRing?: boolean;
  className: string;
  children: ReactNode;
}) {
  const title = eventTitle(event.title);
  const ended = eventEnded(event, now);
  return (
    <IntentLink
      {...link}
      aria-current={selected ? "true" : undefined}
      aria-label={timeLabel ? `${title}, ${timeLabel}` : undefined}
      title={timeLabel ? `${title} · ${timeLabel}` : title}
      style={{ "--calendar-color": event.color ?? "var(--primary)" }}
      className={cn(
        "rounded-md border-l-3 border-(--calendar-color) bg-(--calendar-color)/25 px-1.5 py-1 text-xs text-foreground transition-colors outline-none hover:bg-(--calendar-color)/35 focus-visible:ring-2 focus-visible:ring-ring",
        selected
          ? ["ring-2 ring-ring", insetRing && "ring-inset"]
          : [
              "not-focus-visible:shadow-calendar-event",
              ended && "bg-(--calendar-color)/15 hover:bg-(--calendar-color)/25",
            ],
        insetRing && "focus-visible:ring-inset",
        event.status === "cancelled" && "line-through opacity-60",
        className,
      )}
    >
      {children}
    </IntentLink>
  );
}

/** Compact metadata line for an event: calendar name, location, conference call, and attendee count. */
export function CalendarEventMeta({
  event,
  showCalendar = false,
  compact = false,
}: {
  event: CalendarEventSummary;
  showCalendar?: boolean;
  compact?: boolean;
}) {
  const layout = compact
    ? { icon: "size-3.5 shrink-0", row: "gap-1", count: "ml-auto", people: "sr-only" }
    : { icon: "size-3 shrink-0", row: "flex-wrap gap-x-3 gap-y-0.5" };
  const location = compact && event.conferenceUrl ? null : event.location;
  return (
    <span className={cn("flex items-center text-xs text-muted-foreground", layout.row)}>
      {!compact && showCalendar && <span className="truncate">{event.calendarName}</span>}
      {location && (
        <span className="inline-flex max-w-full min-w-0 items-center gap-1">
          <MapPin aria-hidden className={layout.icon} />
          <span className="truncate">{location}</span>
        </span>
      )}
      {event.conferenceUrl && (
        <span className="inline-flex items-center gap-1">
          <Video aria-hidden className={layout.icon} />
          Video call
        </span>
      )}
      {event.attendeeCount > 1 && (
        <span className={cn("inline-flex items-center gap-1", layout.count)}>
          <Users aria-hidden className={layout.icon} />
          <span>
            {event.attendeeCount}
            <span className={layout.people}> people</span>
          </span>
        </span>
      )}
    </span>
  );
}
