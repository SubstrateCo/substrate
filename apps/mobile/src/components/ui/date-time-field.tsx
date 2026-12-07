import * as React from "react";
import { Platform, View } from "react-native";

import {
  BottomSheet,
  BottomSheetHeader,
  BottomSheetTitle,
  type BottomSheetHandle,
} from "@/components/ui/bottom-sheet";
import { Button } from "@/components/ui/button";
import { haptic } from "@/components/ui/haptics";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { useTheme } from "@/theme/provider";
import DateTimePicker, { DateTimePickerAndroid } from "@react-native-community/datetimepicker";
import { CalendarDays, Clock } from "lucide-react-native";

type DateTimeMode = "date" | "time" | "datetime";

type DateTimeFieldProps = {
  mode?: DateTimeMode;
  value: Date | null;
  onChange: (value: Date | null) => void;
  /** Names the field for screen readers and titles the picker sheet. */
  label: string;
  placeholder?: string;
  /** Offers "Clear" in the picker, which sets the value to null. */
  clearable?: boolean;
  minimumDate?: Date;
  maximumDate?: Date;
  disabled?: boolean;
  invalid?: boolean;
  className?: string;
};

function formatValue(mode: DateTimeMode, value: Date) {
  const date: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", year: "numeric" };
  const time: Intl.DateTimeFormatOptions = { hour: "numeric", minute: "2-digit" };
  if (mode === "date") return value.toLocaleDateString(undefined, date);
  if (mode === "time") return value.toLocaleTimeString(undefined, time);
  return value.toLocaleString(undefined, { ...date, ...time });
}

/**
 * A date, time, or date-and-time field on the platform picker. iOS shows the inline calendar or
 * time wheel in a bottom sheet with Done; Android opens its own dialogs, date then time.
 */
function DateTimeField({
  mode = "date",
  value,
  onChange,
  label,
  placeholder = mode === "time" ? "Choose a time" : "Choose a date",
  clearable = false,
  minimumDate,
  maximumDate,
  disabled = false,
  invalid = false,
  className,
}: DateTimeFieldProps) {
  const [picking, setPicking] = React.useState(false);

  function openAndroid() {
    const base = value ?? new Date();
    const clear = clearable
      ? { neutralButton: { label: "Clear" }, onNeutralButtonPress: () => onChange(null) }
      : {};
    DateTimePickerAndroid.open({
      value: base,
      mode: mode === "time" ? "time" : "date",
      minimumDate,
      maximumDate,
      ...clear,
      onValueChange: (_event, picked) => {
        if (mode !== "datetime") return onChange(picked);
        DateTimePickerAndroid.open({
          value: picked,
          mode: "time",
          onValueChange: (_timeEvent, withTime) => onChange(withTime),
        });
      },
    });
  }

  return (
    <>
      <Button
        variant="outline"
        disabled={disabled}
        accessibilityLabel={`${label}: ${value ? formatValue(mode, value) : placeholder}`}
        onPress={() => {
          haptic("selection");
          if (Platform.OS === "android") openAndroid();
          else setPicking(true);
        }}
        className={cn("justify-start px-3", invalid && "border-destructive", className)}
      >
        <Icon
          as={mode === "time" ? Clock : CalendarDays}
          className="size-4 text-muted-foreground"
        />
        <Text
          className={cn("flex-1 text-base font-normal", !value && "text-muted-foreground")}
          numberOfLines={1}
        >
          {value ? formatValue(mode, value) : placeholder}
        </Text>
      </Button>
      {picking ? (
        <DateTimeSheet
          mode={mode}
          label={label}
          value={value}
          clearable={clearable}
          minimumDate={minimumDate}
          maximumDate={maximumDate}
          onDone={onChange}
          onClose={() => setPicking(false)}
        />
      ) : null}
    </>
  );
}

function DateTimeSheet({
  mode,
  label,
  value,
  clearable,
  minimumDate,
  maximumDate,
  onDone,
  onClose,
}: {
  mode: DateTimeMode;
  label: string;
  value: Date | null;
  clearable: boolean;
  minimumDate?: Date;
  maximumDate?: Date;
  onDone: (value: Date | null) => void;
  onClose: () => void;
}) {
  const sheet = React.useRef<BottomSheetHandle>(null);
  const { colors, colorScheme } = useTheme();
  const [draft, setDraft] = React.useState(() => value ?? new Date());
  const finish = (next: Date | null) => {
    onDone(next);
    sheet.current?.close();
  };
  return (
    <BottomSheet ref={sheet} onClose={onClose}>
      <BottomSheetHeader>
        <BottomSheetTitle>{label}</BottomSheetTitle>
      </BottomSheetHeader>
      <View className="items-center px-3">
        <DateTimePicker
          value={draft}
          mode={mode}
          display={mode === "time" ? "spinner" : "inline"}
          minimumDate={minimumDate}
          maximumDate={maximumDate}
          themeVariant={colorScheme}
          accentColor={colors.primary}
          onValueChange={(_event, picked) => setDraft(picked)}
        />
      </View>
      <View className="flex-row justify-end gap-2 border-t border-border px-5 py-3">
        {clearable && value ? (
          <Button variant="ghost" size="sm" onPress={() => finish(null)}>
            <Text>Clear</Text>
          </Button>
        ) : null}
        <Button size="sm" onPress={() => finish(draft)}>
          <Text>Done</Text>
        </Button>
      </View>
    </BottomSheet>
  );
}

export { DateTimeField };
export type { DateTimeFieldProps, DateTimeMode };
