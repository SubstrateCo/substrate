import type { CalendarEventSummary } from "@substrate/contracts/calendar";
import {
  agendaTimeLabel,
  eventEnded,
  eventTitle,
  type AgendaDay,
} from "@substrate/contracts/calendar/view/days";
import { formatDayLabel, formatShortDate, isSameDay } from "@substrate/contracts/format/date";

import { View } from "react-native";

import { CalendarColorDot } from "../calendar-color";
import { Tag } from "@/components/agent-work/work-ui";
import { Icon } from "@/components/ui/icon";
import { Pressable } from "@/components/ui/pressable";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { MapPin, Users, Video } from "lucide-react-native";

/** Days with their events, each day a bordered list, as the web agenda. */
export function CalendarAgenda({
  days,
  now,
  onOpen,
}: {
  days: readonly AgendaDay[];
  now: number;
  onOpen: (event: CalendarEventSummary) => void;
}) {
  return (
    <View accessibilityLabel="Agenda" className="gap-6 p-4">
      {days.map((group) => {
        const label = formatDayLabel(group.day, now);
        const events = [...group.allDay, ...group.timed];
        const today = isSameDay(group.day, now);
        return (
          <View key={group.key} className="gap-2">
            <View className="flex-row items-baseline gap-2">
              <Text
                accessibilityRole="header"
                className={cn("text-sm font-medium", today && "text-primary")}
              >
                {label}
              </Text>
              {label === "Today" || label === "Yesterday" ? (
                <Text className="text-xs text-muted-foreground">
                  {formatShortDate(group.day, now)}
                </Text>
              ) : null}
            </View>
            {events.length === 0 ? (
              <Text className="py-2 text-sm text-muted-foreground">No events</Text>
            ) : (
              <View className="overflow-hidden rounded-xl border border-border bg-card">
                {events.map((event, index) => (
                  <AgendaRow
                    key={event.entityId}
                    event={event}
                    day={group.day}
                    now={now}
                    first={index === 0}
                    onOpen={onOpen}
                  />
                ))}
              </View>
            )}
          </View>
        );
      })}
    </View>
  );
}

function AgendaRow({
  event,
  day,
  now,
  first,
  onOpen,
}: {
  event: CalendarEventSummary;
  day: Date;
  now: number;
  first: boolean;
  onOpen: (event: CalendarEventSummary) => void;
}) {
  const cancelled = event.status === "cancelled";
  const ended = eventEnded(event, now);
  const time = agendaTimeLabel(event, day);
  const title = eventTitle(event.title);
  return (
    <Pressable
      pressScale={false}
      accessibilityRole="button"
      accessibilityLabel={`${title}, ${time}`}
      onPress={() => onOpen(event)}
      className={cn("gap-2.5 px-3 py-2.5 active:bg-row-hover", !first && "border-t border-border")}
    >
      <Text className="text-xs text-muted-foreground">{time}</Text>
      <View className="flex-row items-start gap-2.5">
        <CalendarColorDot color={event.color} className="mt-1.5" />
        <View className="min-w-0 flex-1 gap-1">
          <View className="flex-row flex-wrap items-center gap-2">
            <Text
              numberOfLines={1}
              className={cn(
                "shrink text-sm font-medium",
                (ended || cancelled) && "text-muted-foreground",
                cancelled && "line-through",
              )}
            >
              {title}
            </Text>
            {cancelled ? <Tag label="Cancelled" /> : null}
          </View>
          <View className="flex-row flex-wrap items-center gap-x-3 gap-y-0.5">
            <Text numberOfLines={1} className="text-xs text-muted-foreground">
              {event.calendarName}
            </Text>
            {event.location ? (
              <View className="min-w-0 shrink flex-row items-center gap-1">
                <Icon as={MapPin} className="size-3 text-muted-foreground" />
                <Text numberOfLines={1} className="shrink text-xs text-muted-foreground">
                  {event.location}
                </Text>
              </View>
            ) : null}
            {event.conferenceUrl ? (
              <View className="flex-row items-center gap-1">
                <Icon as={Video} className="size-3 text-muted-foreground" />
                <Text className="text-xs text-muted-foreground">Video call</Text>
              </View>
            ) : null}
            {event.attendeeCount > 1 ? (
              <View className="flex-row items-center gap-1">
                <Icon as={Users} className="size-3 text-muted-foreground" />
                <Text className="text-xs text-muted-foreground">{`${event.attendeeCount} people`}</Text>
              </View>
            ) : null}
          </View>
        </View>
      </View>
    </Pressable>
  );
}
