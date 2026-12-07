import type { CalendarEventSummary } from "@substrate/contracts/calendar";
import {
  compareEvents,
  eventEnded,
  eventOnDay,
  eventTitle,
} from "@substrate/contracts/calendar/view/days";
import {
  dayMinutes,
  initialScrollMinutes,
  layoutDay,
  nowMinutes,
  type PlacedEvent,
} from "@substrate/contracts/calendar/view/week-layout";
import {
  formatDayLabel,
  formatHour,
  formatTime,
  formatTimeRange,
  formatWeekdayShort,
  isSameDay,
} from "@substrate/contracts/format/date";

import { useEffect, useEffectEvent, useRef, type ReactElement } from "react";
import { ScrollView, View, type RefreshControlProps } from "react-native";

import { tint, useCalendarColor } from "../calendar-color";
import { Button } from "@/components/ui/button";
import { haptic } from "@/components/ui/haptics";
import { Pressable } from "@/components/ui/pressable";
import { Text } from "@/components/ui/text";
import { useNow } from "@/features/agent-work/use-now";
import { cn } from "@/lib/utils";

const hourHeight = 48;
const gridHeight = hourHeight * 24;
const hours = Array.from({ length: 24 }, (_, hour) => hour);
const hourLabelOffset = 8;
const compactBlockMinutes = 30;
const oneLineBlockMinutes = 45;
const px = (minutes: number) => (minutes / dayMinutes) * gridHeight;

/** The seven days of the week; the chosen one shows below. */
export function WeekDayStrip({
  days,
  weekday,
  now,
  onSelect,
}: {
  days: readonly Date[];
  weekday: number;
  now: number;
  onSelect: (index: number) => void;
}) {
  return (
    <View accessibilityLabel="Week days" className="flex-row border-b border-border">
      {days.map((day, index) => {
        const selected = weekday === index;
        return (
          <Button
            key={day.getTime()}
            variant="ghost"
            pressScale={false}
            accessibilityLabel={formatDayLabel(day, now)}
            accessibilityState={{ selected }}
            onPress={() => {
              if (selected) return;
              haptic("selection");
              onSelect(index);
            }}
            className={cn(
              "min-h-12 min-w-0 flex-1 flex-col gap-0 rounded-md px-0 py-1",
              selected && "bg-accent",
            )}
          >
            <Text className="text-xs font-normal text-muted-foreground">
              {formatWeekdayShort(day)}
            </Text>
            <Text
              className={cn(
                "text-sm font-medium",
                selected && "text-accent-foreground",
                isSameDay(day, now) && "text-primary",
              )}
            >
              {day.getDate()}
            </Text>
          </Button>
        );
      })}
    </View>
  );
}

/**
 * One day's time grid, as the web week shows on a phone: all-day events above, then the hours,
 * opening scrolled to the first event or 7 AM. The now line moves each minute.
 */
export function CalendarDay({
  day,
  events,
  now,
  onOpen,
  refreshControl,
}: {
  day: Date;
  events: readonly CalendarEventSummary[];
  now: number;
  onOpen: (event: CalendarEventSummary) => void;
  refreshControl?: ReactElement<RefreshControlProps>;
}) {
  const allDay = events
    .filter((event) => event.allDay && eventOnDay(event, day))
    .sort(compareEvents);
  const placed = layoutDay(events, day);
  const scroller = useRef<ScrollView>(null);
  const start = initialScrollMinutes(placed);
  const dayKey = day.getTime();
  const scrollToStart = useEffectEvent(() =>
    scroller.current?.scrollTo({ y: Math.max(0, px(start) - hourLabelOffset), animated: false }),
  );
  // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Scroll when the shown day changes, not on every refresh of its events.
  useEffect(() => scrollToStart(), [dayKey]);
  return (
    <View className="flex-1">
      {allDay.length ? (
        <View className="flex-row border-b border-border">
          <Text className="w-14 px-2 py-1.5 text-right text-xs text-muted-foreground">All day</Text>
          <View className="min-w-0 flex-1 gap-0.5 border-l border-border p-0.5">
            {allDay.map((event) => (
              <EventBlock
                key={event.entityId}
                event={event}
                now={now}
                density="chip"
                onOpen={onOpen}
              />
            ))}
          </View>
        </View>
      ) : null}
      <ScrollView
        ref={scroller}
        refreshControl={refreshControl}
        accessibilityLabel={formatDayLabel(day, now)}
        contentContainerStyle={{ height: gridHeight }}
      >
        <View className="flex-1 flex-row">
          <View accessible={false} className="w-14">
            {hours.map((hour) => (
              <View key={hour} style={{ height: hourHeight }}>
                {hour > 0 ? (
                  <Text className="absolute -top-2 right-2 text-xs text-muted-foreground">
                    {formatHour(new Date(2000, 0, 1, hour))}
                  </Text>
                ) : null}
              </View>
            ))}
          </View>
          <View className="min-w-0 flex-1 border-l border-border">
            {hours.map((hour) => (
              <View
                key={hour}
                accessible={false}
                className="border-b border-border"
                style={{ height: hourHeight }}
              />
            ))}
            {placed.map((item) => (
              <PlacedBlock key={item.event.entityId} item={item} now={now} onOpen={onOpen} />
            ))}
            {isSameDay(day, now) ? <NowLine /> : null}
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

function PlacedBlock({
  item,
  now,
  onOpen,
}: {
  item: PlacedEvent;
  now: number;
  onOpen: (event: CalendarEventSummary) => void;
}) {
  return (
    <View
      className="absolute p-px pr-1"
      style={{
        top: px(item.top),
        height: px(item.height),
        left: `${(item.column / item.columns) * 100}%`,
        width: `${100 / item.columns}%`,
      }}
    >
      <EventBlock
        event={item.event}
        now={now}
        density={blockDensity(item.height)}
        onOpen={onOpen}
      />
    </View>
  );
}

function blockDensity(minutes: number) {
  if (minutes < compactBlockMinutes) return "compact";
  if (minutes < oneLineBlockMinutes) return "one-line";
  return "default";
}

function EventBlock({
  event,
  now,
  density,
  onOpen,
}: {
  event: CalendarEventSummary;
  now: number;
  density: "default" | "one-line" | "compact" | "chip";
  onOpen: (event: CalendarEventSummary) => void;
}) {
  const color = useCalendarColor(event.color);
  const ended = eventEnded(event, now);
  const cancelled = event.status === "cancelled";
  const title = eventTitle(event.title);
  const time = event.allDay ? "All day" : formatTimeRange(event.startsAt, event.endsAt);
  const titleClass = cn(
    "text-xs font-medium",
    ended ? "text-muted-foreground" : "text-foreground",
    cancelled && "line-through",
  );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}, ${time}`}
      onPress={() => onOpen(event)}
      className={cn(
        "overflow-hidden rounded-md border-l-[3px] px-1.5",
        density === "chip" ? "py-0.5" : "flex-1",
        density === "default" ? "py-0.5" : "flex-row gap-1",
        density === "compact" && "items-center py-0",
        density === "one-line" && "py-0.5",
        cancelled && "opacity-60",
      )}
      style={{ borderLeftColor: color, backgroundColor: tint(color, ended ? 0.08 : 0.15) }}
    >
      {density === "default" ? (
        <>
          <Text numberOfLines={1} className={titleClass}>
            {title}
          </Text>
          <Text numberOfLines={1} className="text-xs text-muted-foreground">
            {time}
          </Text>
        </>
      ) : (
        <>
          <Text numberOfLines={1} className={cn(titleClass, "shrink-0")}>
            {title}
          </Text>
          {density === "chip" ? null : (
            <Text numberOfLines={1} className="min-w-0 shrink text-xs text-muted-foreground">
              {formatTime(event.startsAt)}
            </Text>
          )}
        </>
      )}
    </Pressable>
  );
}

/** The current time in today's column. It owns the minute clock, so the day does not re-render. */
function NowLine() {
  const now = useNow(true, 60_000);
  return (
    <View
      accessible={false}
      pointerEvents="none"
      className="absolute inset-x-0 z-10 h-0.5 bg-primary"
      style={{ top: px(nowMinutes(new Date(now))) }}
    >
      <View className="absolute -left-1 -top-1 size-2.5 rounded-full bg-primary" />
    </View>
  );
}
