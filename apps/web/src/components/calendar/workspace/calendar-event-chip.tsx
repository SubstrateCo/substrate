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
  selected?: boolean;
  link: CalendarEventLink;
  timeLabel?: string;
  insetRing?: boolean;
  className?: string;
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
        !selected && "not-focus-visible:shadow-calendar-event",
        insetRing && "focus-visible:ring-inset",
        ended && !selected && "bg-(--calendar-color)/15 hover:bg-(--calendar-color)/25",
        selected && (insetRing ? "ring-2 ring-inset ring-ring" : "ring-2 ring-ring"),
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
  const iconClass = compact ? "size-3.5 shrink-0" : "size-3 shrink-0";
  const showLocation = Boolean(event.location && (!compact || !event.conferenceUrl));
  return (
    <span
      className={cn(
        "flex items-center text-xs text-muted-foreground",
        compact ? "gap-1" : "flex-wrap gap-x-3 gap-y-0.5",
      )}
    >
      {!compact && showCalendar && <span className="truncate">{event.calendarName}</span>}
      {showLocation && (
        <span className="inline-flex max-w-full min-w-0 items-center gap-1">
          <MapPin aria-hidden className={iconClass} />
          <span className="truncate">{event.location}</span>
        </span>
      )}
      {event.conferenceUrl && (
        <span className="inline-flex items-center gap-1">
          <Video aria-hidden className={iconClass} />
          Video call
        </span>
      )}
      {event.attendeeCount > 1 && (
        <span className={cn("inline-flex items-center gap-1", compact && "ml-auto")}>
          <Users aria-hidden className={iconClass} />
          {compact ? (
            <>
              {event.attendeeCount}
              <span className="sr-only"> people</span>
            </>
          ) : (
            `${event.attendeeCount} people`
          )}
        </span>
      )}
    </span>
  );
}
