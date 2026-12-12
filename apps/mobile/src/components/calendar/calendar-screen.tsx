import { useEffect, useState } from "react";
import { ScrollView, View } from "react-native";

import { dateLabel, eventDate, monthWeeks, occurs, shift } from "./dates";
import { EventCard, tone } from "./event-card";
import { EventDetail } from "./event-detail";
import { useEvents } from "./queries";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import type { QueryScope } from "@/queries/keys";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react-native";

const modes = ["Day", "Week", "Month"] as const;
type Mode = (typeof modes)[number];

function ComingUp({
  scope,
  now,
  onOpen,
}: {
  scope: QueryScope;
  now: Date;
  onOpen: (id: string) => void;
}) {
  const upcoming = useEvents(scope, now, shift(now, 30));
  const next = upcoming.data
    ?.filter((event) => eventDate(event) >= now && eventDate(event) < shift(now, 31))
    .slice(0, 5);
  return (
    <View className="gap-2">
      <Text className="text-xl font-semibold tracking-tight">Coming up</Text>
      {upcoming.isError && (
        <Button variant="outline" onPress={() => upcoming.refetch()}>
          <Text>Retry upcoming events</Text>
        </Button>
      )}
      {!upcoming.isError &&
        (next?.length ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerClassName="gap-2"
          >
            {next.map((event) => (
              <EventCard key={event.entityId} event={event} scope={scope} onOpen={onOpen} />
            ))}
          </ScrollView>
        ) : (
          <Text className="text-sm text-muted-foreground">
            {upcoming.isPending ? "Loading events…" : "No upcoming events in the next 30 days."}
          </Text>
        ))}
    </View>
  );
}

function MonthPicker({ day, select }: { day: Date; select: (date: Date) => void }) {
  const [years, setYears] = useState(false);
  return (
    <View className="flex-row items-center gap-1">
      <Button
        variant="ghost"
        size="sm"
        accessibilityLabel="Choose year"
        onPress={() => setYears(!years)}
        className="h-11 flex-row items-center gap-1 rounded-full bg-card px-3"
      >
        <Text className="text-sm font-semibold">{day.getFullYear()}</Text>
        <Icon as={ChevronDown} className="size-4 text-muted-foreground" />
      </Button>
      {[-2, -1, 0, 1, 2].map((offset) => {
        const date = shift(day, 0, years ? offset * 12 : offset);
        return (
          <Button
            variant="ghost"
            size="sm"
            key={offset}
            accessibilityState={{ selected: !offset }}
            onPress={() => {
              select(date);
              setYears(false);
            }}
            className={`h-11 flex-1 rounded-full px-0 ${offset ? "bg-card" : "bg-foreground"}`}
          >
            <Text
              className={`text-sm font-medium ${offset ? "text-foreground" : "text-background"}`}
            >
              {years ? date.getFullYear() : date.toLocaleDateString("en-US", { month: "short" })}
            </Text>
          </Button>
        );
      })}
    </View>
  );
}

export function CalendarScreen({ scope }: { scope: QueryScope }) {
  const [now, setNow] = useState(() => new Date());
  const [day, select] = useState(() => shift(now));
  const [mode, setMode] = useState<Mode>("Month");
  const [opened, open] = useState<string>();
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(timer);
  }, []);
  const month = mode === "Month";
  const offset = { Month: 1 - day.getDate(), Week: -day.getDay(), Day: 0 };
  const first = shift(day, offset[mode]);
  const last = month ? shift(first, -1, 1) : shift(first, mode === "Week" ? 6 : 0);
  const events = useEvents(scope, first, last);
  const onDate = (date: Date) => events.data?.filter((event) => occurs(event, date)) ?? [];
  const step = mode === "Week" ? 7 : 1;
  if (opened) return <EventDetail scope={scope} id={opened} close={() => open(undefined)} />;
  return (
    <View className="flex-1 bg-background">
      <ScrollView contentContainerClassName="grow gap-3 p-3">
        {month && <ComingUp scope={scope} now={now} onOpen={open} />}
        <MonthPicker day={day} select={select} />
        {events.isError && (
          <Button variant="outline" onPress={() => events.refetch()}>
            <Text>Retry loading calendar</Text>
          </Button>
        )}
        {events.isPending && <Text>Loading calendar…</Text>}
        {events.isSuccess &&
          (month ? (
            <View className="grow rounded-2xl bg-card px-1 py-2">
              <View className="flex-row pb-1">
                {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((label) => (
                  <Text key={label} className="flex-1 text-center text-xs text-muted-foreground">
                    {label}
                  </Text>
                ))}
              </View>
              {monthWeeks(day).map((week) => (
                <View
                  key={week[0]?.getTime()}
                  className="min-h-16 grow flex-row border-t border-border"
                >
                  {week.map((date) => {
                    const entries = date.getMonth() === day.getMonth() ? onDate(date) : [];
                    const today = date.getTime() === shift(now).getTime();
                    return (
                      <Button
                        variant="ghost"
                        key={date.getTime()}
                        role="button"
                        accessibilityLabel={`${dateLabel(date)}, ${entries.length} events`}
                        onPress={() => {
                          select(date);
                          setMode("Day");
                        }}
                        className="min-w-0 flex-1 flex-col items-stretch justify-start gap-0.5 px-0.5 py-1"
                      >
                        <Text
                          className={`size-6 self-center rounded-full text-center text-sm font-medium leading-6 ${today ? "bg-primary text-primary-foreground" : ""} ${!today && date.getMonth() !== day.getMonth() ? "text-muted-foreground opacity-50" : ""}`}
                        >
                          {date.getDate()}
                        </Text>
                        {entries.slice(0, entries.length > 2 ? 1 : 2).map((event) => (
                          <Text
                            key={event.entityId}
                            numberOfLines={1}
                            className={`rounded px-0.5 text-center text-xs font-medium ${tone(event.title)}`}
                          >
                            {(event.title.trim() || "Event").split(/\s/)[0]}
                          </Text>
                        ))}
                        {entries.length > 2 && (
                          <Text className="text-center text-xs text-muted-foreground">
                            +{entries.length - 1}
                          </Text>
                        )}
                      </Button>
                    );
                  })}
                </View>
              ))}
            </View>
          ) : (
            <>
              <View className="flex-row items-center justify-between">
                <Button
                  variant="ghost"
                  size="icon"
                  accessibilityLabel={`Previous ${mode}`}
                  onPress={() => select(shift(day, -step))}
                >
                  <Icon as={ChevronLeft} />
                </Button>
                <Text className="font-semibold">
                  {dateLabel(first)}
                  {step === 7 ? ` – ${dateLabel(last)}` : ""}
                </Text>
                <Button
                  variant="ghost"
                  size="icon"
                  accessibilityLabel={`Next ${mode}`}
                  onPress={() => select(shift(day, step))}
                >
                  <Icon as={ChevronRight} />
                </Button>
              </View>
              {Array.from({ length: step }, (_, i) => {
                const date = shift(first, i);
                const entries = onDate(date);
                return (
                  <View key={date.getTime()} className="gap-2">
                    {step === 7 && <Text className="font-semibold">{dateLabel(date)}</Text>}
                    {entries.length ? (
                      entries.map((event) => (
                        <EventCard key={event.entityId} event={event} onOpen={open} />
                      ))
                    ) : (
                      <Text className="text-sm text-muted-foreground">No events</Text>
                    )}
                  </View>
                );
              })}
            </>
          ))}
      </ScrollView>
      {/* When creation is supported, put Add beside this pill. Lead with a large title and
        type chips, then paired start/end tiles, guest avatars and one permissions row.
        Give the call link its own card; group location/reminders and visibility/busy separately. */}
      <View className="flex-row items-center gap-2 px-3 pb-2 pt-1">
        <View className="flex-1 flex-row rounded-full bg-foreground p-1">
          {modes.map((item) => (
            <Button
              variant="ghost"
              size="sm"
              key={item}
              accessibilityState={{ selected: item === mode }}
              onPress={() => setMode(item)}
              className={`h-11 flex-1 rounded-full px-0 ${item === mode ? "bg-card" : ""}`}
            >
              <Text
                className={`text-sm font-medium ${item === mode ? "text-foreground" : "text-background"}`}
              >
                {item}
              </Text>
            </Button>
          ))}
        </View>
        <Button className="rounded-full" onPress={() => select(shift(new Date()))}>
          <Text>Today</Text>
        </Button>
      </View>
    </View>
  );
}
