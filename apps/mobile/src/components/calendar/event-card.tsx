import type { CalendarEventSummary } from "@substrate/contracts/calendar";

import { View } from "react-native";

import { clock, dateLabel, eventDate } from "./dates";
import { useEvent } from "./queries";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import type { QueryScope } from "@/queries/keys";
import { Clock, MapPin, Video } from "lucide-react-native";

const tones = [
  "bg-row-selected text-row-selected-foreground",
  "bg-chart-2/20 text-success",
  "bg-chart-5/20 text-warning-text",
  "bg-chart-4/20 text-destructive",
  "bg-chart-1/15 text-primary",
];

export function tone(title: string) {
  let hash = 0;
  for (const letter of title) hash = (hash * 31 + letter.charCodeAt(0)) >>> 0;
  return tones[hash % tones.length];
}

function Guests({ scope, id }: { scope: QueryScope; id: string }) {
  const { data } = useEvent(scope, id);
  const guests =
    data?.attendees.filter((person) => person.role !== "resource" && person.role !== "declined") ??
    [];
  return (
    <View className="flex-row pl-1">
      {guests.slice(0, 3).map((guest) => {
        const name = guest.displayName || guest.email;
        return (
          <Text
            key={guest.email}
            accessibilityLabel={name}
            className={`-ml-1 size-6 rounded-full border border-card text-center text-xs font-semibold leading-5 ${tone(name)}`}
          >
            {name.slice(0, 1).toUpperCase()}
          </Text>
        );
      })}
      {guests.length > 3 && (
        <Text className="ml-1 text-xs text-muted-foreground">+{guests.length - 3}</Text>
      )}
    </View>
  );
}

export function EventCard({
  event,
  scope,
  onOpen,
}: {
  event: CalendarEventSummary;
  scope?: QueryScope;
  onOpen: (id: string) => void;
}) {
  const placeIcon = event.location ? MapPin : Clock;
  return (
    <Button
      variant="ghost"
      onPress={() => onOpen(event.entityId)}
      className={`flex-col items-stretch gap-1 rounded-2xl bg-card ${scope ? "w-56 p-3" : "p-4"}`}
    >
      <View className="flex-row items-center justify-between">
        <Text className={`rounded-full px-2 py-0.5 text-xs font-medium ${tone(event.title)}`}>
          {dateLabel(eventDate(event))}
        </Text>
        {scope && event.attendeeCount > 0 ? <Guests scope={scope} id={event.entityId} /> : null}
      </View>
      <Text numberOfLines={scope ? 1 : undefined} className="text-base font-semibold">
        {event.title || "Untitled event"}
      </Text>
      <View className="flex-row items-center gap-1">
        <Icon
          as={event.conferenceUrl ? Video : placeIcon}
          className="size-4 text-muted-foreground"
        />
        <Text className="text-sm text-muted-foreground">
          {event.allDay ? "All day" : `${clock(event.startsAt)} – ${clock(event.endsAt)}`}
        </Text>
      </View>
      {!scope && event.location && (
        <Text className="text-sm text-muted-foreground">{event.location}</Text>
      )}
    </Button>
  );
}
