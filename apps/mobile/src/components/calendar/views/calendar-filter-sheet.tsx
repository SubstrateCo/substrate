import type { CalendarView } from "@substrate/contracts/calendar";
import type { CalendarGroup } from "@substrate/contracts/calendar/view/groups";
import { calendarSyncHint } from "@substrate/contracts/calendar/view/labels";

import { useRef } from "react";
import { View } from "react-native";

import { CalendarColorDot } from "../calendar-color";
import { ProviderIcon } from "../provider-icon";
import {
  BottomSheet,
  BottomSheetHeader,
  BottomSheetScrollView,
  BottomSheetTitle,
  type BottomSheetHandle,
} from "@/components/ui/bottom-sheet";
import { haptic } from "@/components/ui/haptics";
import { Icon } from "@/components/ui/icon";
import { Pressable } from "@/components/ui/pressable";
import { Switch } from "@/components/ui/switch";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { Pause, RefreshCw, TriangleAlert, Unlink } from "lucide-react-native";

const title = "Calendars";
const hintIcons = {
  disconnected: Unlink,
  paused: Pause,
  syncing: RefreshCw,
  problem: TriangleAlert,
};

/** A sync state beside a calendar's name, shown only when it is not simply up to date. */
function CalendarSyncHint({ calendar }: { calendar: CalendarView }) {
  const hint = calendarSyncHint(calendar);
  if (!hint) return null;
  return (
    <Icon
      as={hintIcons[hint.kind]}
      accessibilityLabel={hint.label}
      className={cn("size-3.5", hint.kind === "problem" ? "text-warning" : "text-muted-foreground")}
    />
  );
}

/** Which calendars the view shows, grouped by account, as the web's Calendars menu. */
export function CalendarFilterSheet({
  groups,
  hidden,
  onToggle,
  onClose,
}: {
  groups: readonly CalendarGroup[];
  hidden: ReadonlySet<string>;
  onToggle: (calendarEntityId: string, visible: boolean) => void;
  onClose: () => void;
}) {
  const sheet = useRef<BottomSheetHandle>(null);
  return (
    <BottomSheet ref={sheet} onClose={onClose}>
      <BottomSheetHeader className="border-b border-border">
        <BottomSheetTitle>{title}</BottomSheetTitle>
      </BottomSheetHeader>
      <BottomSheetScrollView className="shrink" contentContainerClassName="gap-5 py-3">
        {groups.map((group) => (
          <View key={group.key} accessibilityLabel={group.label} className="gap-0.5">
            <View className="flex-row items-center gap-2 px-5 py-1.5">
              {group.provider ? (
                <ProviderIcon provider={group.provider} />
              ) : (
                <Icon as={Unlink} className="size-4 text-muted-foreground" />
              )}
              <Text numberOfLines={1} className="flex-1 text-xs font-medium text-muted-foreground">
                {group.label}
              </Text>
            </View>
            {group.calendars.map((calendar) => {
              const visible = !hidden.has(calendar.entityId);
              const hint = calendarSyncHint(calendar);
              return (
                <Pressable
                  key={calendar.entityId}
                  pressScale={false}
                  accessibilityRole="switch"
                  accessibilityState={{ checked: visible }}
                  accessibilityLabel={calendar.name}
                  accessibilityHint={hint?.label}
                  onPress={() => {
                    haptic("selection");
                    onToggle(calendar.entityId, !visible);
                  }}
                  className="min-h-12 flex-row items-center gap-3 px-5 py-2 active:bg-row-hover"
                >
                  <CalendarColorDot color={calendar.color} />
                  <Text numberOfLines={1} className="min-w-0 flex-1 text-sm">
                    {calendar.name}
                  </Text>
                  <CalendarSyncHint calendar={calendar} />
                  <Switch
                    checked={visible}
                    onCheckedChange={(checked) => onToggle(calendar.entityId, checked)}
                    accessibilityLabel={calendar.name}
                  />
                </Pressable>
              );
            })}
          </View>
        ))}
      </BottomSheetScrollView>
    </BottomSheet>
  );
}
