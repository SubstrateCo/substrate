import { Linking, ScrollView, View } from "react-native";

import { clock, dateLabel, eventDate } from "./dates";
import { tone } from "./event-card";
import { useEvent } from "./queries";
import { openCalendarConnection } from "@/components/interactions/calendar-source";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { captureToast } from "@/lib/toast";
import type { QueryScope } from "@/queries/keys";
import { ChevronLeft, Video } from "lucide-react-native";

export function EventDetail({
  scope,
  id,
  close,
}: {
  scope: QueryScope;
  id: string;
  close: () => void;
}) {
  const query = useEvent(scope, id);
  const event = query.data;
  const link = event?.conferenceUrl;
  const guests = event?.attendees.filter((person) => person.role !== "resource") ?? [];
  return (
    <ScrollView className="bg-background" contentContainerClassName="gap-4 p-4">
      <Button variant="ghost" className="self-start px-0" onPress={close}>
        <Icon as={ChevronLeft} />
        <Text>Calendar</Text>
      </Button>
      {query.isError && (
        <Button variant="outline" onPress={() => query.refetch()}>
          <Text>Retry loading event</Text>
        </Button>
      )}
      {query.isPending && <Text>Loading event…</Text>}
      {query.isSuccess && event && (
        <>
          <View className="gap-1">
            <Text className="text-3xl font-semibold tracking-tight">
              {event.title || "Untitled event"}
            </Text>
            <Text className="text-sm text-muted-foreground">{event.calendarName}</Text>
          </View>
          <View className="flex-row gap-2">
            {["Start", "End"].map((label, index) => {
              const date = eventDate(event, index === 1);
              return (
                <View key={label} className="flex-1 gap-1 rounded-2xl bg-card p-4">
                  <Text className="text-sm text-muted-foreground">{label}</Text>
                  <Text className="text-xl font-semibold">
                    {event.allDay ? "All day" : clock(index ? event.endsAt : event.startsAt)}
                  </Text>
                  <Text className="text-sm text-muted-foreground">
                    {dateLabel(date)}, {date.getFullYear()}
                  </Text>
                </View>
              );
            })}
          </View>
          {guests.length > 0 && (
            <View className="gap-3 rounded-2xl bg-card p-4">
              <Text className="font-semibold">Guests · {guests.length}</Text>
              {guests.map((guest) => {
                const name = guest.displayName || guest.email;
                const status =
                  guest.responseStatus === "needs_action" ? "Awaiting reply" : guest.responseStatus;
                return (
                  <View key={guest.email} className="flex-row items-center gap-2">
                    <Text
                      className={`size-8 rounded-full text-center font-semibold leading-8 ${tone(name)}`}
                    >
                      {name.slice(0, 1).toUpperCase()}
                    </Text>
                    <Text className="flex-1">{name}</Text>
                    <Text className="text-xs text-muted-foreground">
                      {guest.isOrganizer ? "Organizer" : status}
                    </Text>
                  </View>
                );
              })}
            </View>
          )}
          {link && /^https:\/\//i.test(link) && (
            <Button
              className="rounded-2xl"
              onPress={() => {
                const toast = captureToast();
                void Linking.openURL(link).catch(() =>
                  toast.error("Couldn’t open the meeting link."),
                );
              }}
            >
              <Icon as={Video} />
              <Text>
                {link.startsWith("https://meet.google.com/") ? "Join Google Meet" : "Join meeting"}
              </Text>
            </Button>
          )}
          {(event.location || event.description) && (
            <View className="gap-2 rounded-2xl bg-card p-4">
              {event.location && <Text className="font-medium">{event.location}</Text>}
              {event.description && (
                <Text className="text-muted-foreground">{event.description}</Text>
              )}
            </View>
          )}
          {process.env.EXPO_PUBLIC_WEB_URL && (
            <Button
              variant="ghost"
              onPress={() => openCalendarConnection(scope.organizationId, id)}
            >
              <Text>Open in web calendar</Text>
            </Button>
          )}
        </>
      )}
    </ScrollView>
  );
}
