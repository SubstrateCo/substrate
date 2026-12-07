import type { CalendarEventSummary } from "@substrate/contracts/calendar";
import { eventOnDay, groupEventsByDay } from "@substrate/contracts/calendar/view/days";
import { formatDayLabel, formatWeekdayShort, isSameDay } from "@substrate/contracts/format/date";

import { useState } from "react";
import { View } from "react-native";

import { CalendarAgenda } from "./calendar-agenda";
import { Button } from "@/components/ui/button";
import { haptic } from "@/components/ui/haptics";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";

const weekdays = Array.from({ length: 7 }, (_, index) =>
  formatWeekdayShort(new Date(2026, 10, 22 + index)),
);

/**
 * The month as the web shows it on a phone: a compact grid with a dot on days that have events,
 * and the chosen day's agenda below. Mount it per month so the chosen day starts fresh.
 */
export function CalendarMonth({
  days,
  events,
  now,
  onOpen,
}: {
  days: readonly Date[];
  events: readonly CalendarEventSummary[];
  now: number;
  onOpen: (event: CalendarEventSummary) => void;
}) {
  const [selectedDay, setSelectedDay] = useState(
    () =>
      days.find((day) => isSameDay(day, now)) ??
      days.find((day) => events.some((event) => eventOnDay(event, day))) ??
      days[0]!,
  );
  const offset = days[0]!.getDay();
  const cells: (Date | null)[] = [...Array.from({ length: offset }, () => null), ...days];
  const weeks = Array.from({ length: Math.ceil(cells.length / 7) }, (_, index) =>
    cells.slice(index * 7, index * 7 + 7),
  );
  return (
    <View accessibilityLabel="Month">
      <View className="border-b border-border pb-1">
        <View className="flex-row">
          {weekdays.map((name) => (
            <Text key={name} className="flex-1 py-2 text-center text-xs text-muted-foreground">
              {name}
            </Text>
          ))}
        </View>
        {weeks.map((week) => (
          <View key={week.find(Boolean)?.getTime()} className="flex-row">
            {Array.from({ length: 7 }, (_, index) => {
              const day = week[index];
              if (!day) return <View key={index} className="flex-1" />;
              const count = events.filter((event) => eventOnDay(event, day)).length;
              const selected = isSameDay(day, selectedDay);
              const label = formatDayLabel(day, now);
              return (
                <Button
                  key={day.getTime()}
                  variant={selected ? "default" : "ghost"}
                  pressScale={false}
                  accessibilityLabel={`${label}${count ? `, ${count} ${count === 1 ? "event" : "events"}` : ""}`}
                  accessibilityState={{ selected }}
                  onPress={() => {
                    if (selected) return;
                    haptic("selection");
                    setSelectedDay(day);
                  }}
                  className="min-h-12 min-w-0 flex-1 flex-col gap-0 px-0 py-1"
                >
                  <Text
                    className={cn(
                      "text-sm font-medium",
                      selected ? "text-primary-foreground" : "text-foreground",
                    )}
                  >
                    {day.getDate()}
                  </Text>
                  <Text
                    accessible={false}
                    className={cn(
                      "h-2 text-xs leading-none",
                      selected ? "text-primary-foreground" : "text-foreground",
                    )}
                  >
                    {count > 0 ? "•" : ""}
                  </Text>
                </Button>
              );
            })}
          </View>
        ))}
      </View>
      <CalendarAgenda
        days={groupEventsByDay(events, [selectedDay], selectedDay)}
        now={now}
        onOpen={onOpen}
      />
    </View>
  );
}
